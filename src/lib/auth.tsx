import { clearChartCache } from "@/lib/chartCache";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Navigate, useLocation } from "react-router-dom";
import { SESSION_EXPIRED_EVENT, setApiUser } from "@/lib/api";
import { disablePushNotifications } from "@/lib/pushNotifications";
import { readOfflineAccount, rememberOfflineAccount } from "@/lib/offlineAccount";
import { clearPushStatus } from "@/lib/pushStatusCache";

interface User {
  id: string;
  email: string;
  user_metadata: { full_name?: string | null; name?: string | null; avatar_url?: string | null };
}

type AuthError = "not_allowed" | "auth_failed" | null;
const SESSION_CHANGE_KEY = "spendy:session-change";

interface AuthContextValue {
  user: User | null;
  offlineUserId?: string;
  isLoading: boolean;
  authError: AuthError;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  isLoading: true,
  authError: null,
  signInWithGoogle: async () => {},
  signOut: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

function clearAccountCaches(userId: string) {
  clearChartCache();
  clearPushStatus(userId);
  try {
    const prefixes = ["spendy:txn-cache:", "spendy:cat-cache:", "spendy:lang-pref:"];
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && prefixes.some((prefix) => key.startsWith(prefix))) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Storage being unavailable must not prevent sign-out.
  }
}

function notifySessionChange() {
  try {
    localStorage.setItem(SESSION_CHANGE_KEY, String(Date.now()));
  } catch {
    // Session revalidation also runs when the app is resumed.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [offlineUserId, setOfflineUserId] = useState<string>();
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<AuthError>(null);
  const currentUserId = useRef<string | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);
  const signingOut = useRef<Promise<void> | null>(null);

  const applyUser = useCallback(
    (next: User | null, error: AuthError = null, expiresAt?: number) => {
      const previous = currentUserId.current ?? readOfflineAccount()?.id;
      if (previous && previous !== next?.id) clearAccountCaches(previous);
      rememberOfflineAccount(next?.id, expiresAt);
      setOfflineUserId(undefined);
      currentUserId.current = next?.id;
      setApiUser(next?.id);
      setUser(next);
      setAuthError(error);
      setIsLoading(false);
      return previous !== next?.id;
    },
    []
  );

  useEffect(() => {
    async function refresh(announceChange = false) {
      if (signingOut.current || request.current) return;
      const controller = new AbortController();
      request.current = controller;
      let response: Response | undefined;
      try {
        response = await fetch("/api/auth/me", {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        const error = response.status === 403 ? "not_allowed" : null;
        let next: User | null = null;
        let expiresAt: number | undefined;
        if (response.ok) {
          const result: { user: User | null; expiresAt?: number } = await response.json();
          if (
            result.user !== null &&
            (typeof result.user?.id !== "string" || !result.user.id || !result.user.user_metadata)
          ) {
            throw new Error("Invalid session response");
          }
          next = result.user;
          expiresAt = result.expiresAt;
        } else if (!error && response.status !== 401) {
          throw new Error(`Could not check session (${response.status})`);
        }
        if (controller.signal.aborted) return;
        const changed = applyUser(next, error, expiresAt);
        if (changed && announceChange) notifySessionChange();
      } catch {
        if (!controller.signal.aborted && !currentUserId.current) {
          // Only a transport failure can fall back to the read-only view.
          const cached = !response ? readOfflineAccount() : undefined;
          const id = cached && cached.expiresAt > Date.now() ? cached.id : undefined;
          setOfflineUserId(id);
          setAuthError(id ? null : "auth_failed");
          setIsLoading(false);
        }
      } finally {
        if (request.current === controller) request.current = undefined;
      }
    }

    const onSessionChange = (event: StorageEvent) => {
      if (event.key !== SESSION_CHANGE_KEY) return;
      setOfflineUserId(undefined);
      request.current?.abort();
      request.current = undefined;
      void refresh();
    };
    const onRefresh = () => void refresh(true);
    const onVisibility = () => {
      if (document.visibilityState === "visible") onRefresh();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) onRefresh();
    };
    void refresh(true);
    window.addEventListener("storage", onSessionChange);
    window.addEventListener("online", onRefresh);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener(SESSION_EXPIRED_EVENT, onRefresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      request.current?.abort();
      request.current = undefined;
      setApiUser(undefined);
      window.removeEventListener("storage", onSessionChange);
      window.removeEventListener("online", onRefresh);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener(SESSION_EXPIRED_EVENT, onRefresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [applyUser]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    window.location.assign("/api/auth/google");
  }, []);

  const signOut = useCallback(() => {
    if (signingOut.current) return signingOut.current;
    const userId = currentUserId.current;
    request.current?.abort();
    request.current = undefined;
    signingOut.current = (async () => {
      if (userId) await disablePushNotifications(userId).catch(() => {});
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        headers: userId ? { "X-Spendy-User": userId } : undefined,
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok && response.status !== 401 && response.status !== 403) {
        throw new Error(`Could not sign out (${response.status})`);
      }
      applyUser(null);
      notifySessionChange();
    })().finally(() => {
      signingOut.current = null;
    });
    return signingOut.current;
  }, [applyUser]);

  const value = useMemo(
    () => ({ user, offlineUserId, isLoading, authError, signInWithGoogle, signOut }),
    [user, offlineUserId, isLoading, authError, signInWithGoogle, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return null;
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  return <>{children}</>;
}
