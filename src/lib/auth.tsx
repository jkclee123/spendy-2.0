import { clearChartCache } from "@/lib/chartCache";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  ReactNode,
} from "react";
import { Session, User as SupabaseUser } from "@supabase/supabase-js";
import { useNavigate, useLocation } from "react-router-dom";
import { supabase, getCachedSession } from "@/lib/supabase";
import { useLanguageReady } from "@/lib/LanguageProvider";
import { disablePushNotifications } from "@/lib/pushNotifications";

export type AuthError = "not_allowed" | null;

interface AuthContextValue {
  user: SupabaseUser | null;
  session: Session | null;
  isLoading: boolean;
  authError: AuthError;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  session: null,
  isLoading: true,
  authError: null,
  clearAuthError: () => {},
  signInWithGoogle: async () => {},
  signOut: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [session, setSession] = useState<Session | null>(() => getCachedSession()?.session ?? null);
  const [isLoading, setIsLoading] = useState(!session);
  const [authError, setAuthError] = useState<AuthError>(null);
  const user = session?.user ?? null;
  const clearingSession = useRef<Promise<void> | null>(null);
  const previousUser = useRef(user?.id);

  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (
        event === "SIGNED_OUT" ||
        (previousUser.current && previousUser.current !== session?.user.id)
      ) {
        clearChartCache();
        // Clear device history even if the worker has been unregistered or is updating.
        try {
          indexedDB.deleteDatabase("spendy-notification-history");
        } catch {
          // Storage being unavailable must not prevent sign-out.
        }
      }
      previousUser.current = session?.user.id;
      setSession(session);
      setIsLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);
  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: window.location.origin,
      },
    });
    if (error) throw error;
  }, []);

  const userId = user?.id;
  const signOutHandler = useCallback(() => {
    if (clearingSession.current) return clearingSession.current;
    clearingSession.current = (async () => {
      if (userId) await disablePushNotifications(userId).catch(() => {});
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
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
    })().finally(() => {
      clearingSession.current = null;
    });
    return clearingSession.current;
  }, [userId]);

  useEffect(() => {
    const email = session?.user.email;
    if (!email) return;
    const controller = new AbortController();
    // Run after the auth callback returns: Supabase can hold its auth lock
    // while calling subscribers. Actual authorization is enforced by RLS.
    void supabase
      .rpc("is_email_allowed", { p_email: email })
      .abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (controller.signal.aborted || error || data !== false) return;
        setAuthError("not_allowed");
        void signOutHandler().catch(() => {});
      });
    return () => controller.abort();
  }, [session, signOutHandler]);

  const value = useMemo(
    () => ({
      user,
      session,
      isLoading,
      authError,
      clearAuthError,
      signInWithGoogle,
      signOut: signOutHandler,
    }),
    [user, session, isLoading, authError, clearAuthError, signInWithGoogle, signOutHandler]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * ProtectedRoute component that redirects to /login if not authenticated.
 * Also signs out automatically if the authenticated user has no DB record.
 */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, isLoading, authError, signOut } = useAuth();
  const { userExists } = useLanguageReady();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!isLoading && !user) {
      navigate("/login", { replace: true, state: { from: location } });
    }
  }, [user, isLoading, navigate, location]);

  useEffect(() => {
    if (userExists === false) {
      void signOut().catch(() => {});
    }
  }, [userExists, signOut]);

  if (isLoading) {
    return null;
  }

  if (!user || userExists === false || authError === "not_allowed") {
    return null;
  }

  return <>{children}</>;
}
