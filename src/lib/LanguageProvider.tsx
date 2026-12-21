import {
  ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { VALID_LANG_VALUES } from "@/hooks/useLanguage";
import { readLangCache, writeLangCache } from "@/lib/langCache";
import { ToastProvider } from "@/components/ui/Toast";
import { logError } from "@/lib/logError";

interface LanguageReadyContextValue {
  isLanguageReady: boolean;
  userExists: boolean | null;
  lang: "en" | "zh-HK";
  userPreference: "system" | "en" | "zh-HK";
  setUserPreference: (lang: "system" | "en" | "zh-HK") => Promise<void>;
}

function detectBrowserLanguage(): "en" | "zh-HK" {
  const browserLang = navigator.language || "en";
  if (browserLang.startsWith("zh")) return "zh-HK";
  return "en";
}

const LanguageReadyContext = createContext<LanguageReadyContextValue>({
  isLanguageReady: false,
  userExists: null,
  lang: detectBrowserLanguage(),
  userPreference: "system",
  setUserPreference: async () => {},
});

export function useLanguageReady() {
  return useContext(LanguageReadyContext);
}

interface LanguageProviderProps {
  children: ReactNode;
}

/**
 * Language provider that syncs user language preference with i18next
 */
export function LanguageProvider({ children }: LanguageProviderProps) {
  const { i18n } = useTranslation();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [userExists, setUserExists] = useState<boolean | null>(null);
  const [userPreference, setUserPref] = useState<"system" | "en" | "zh-HK">(() => {
    if (!user) return "system";
    const cached = readLangCache(user.id);
    if (cached && VALID_LANG_VALUES.includes(cached as (typeof VALID_LANG_VALUES)[number])) {
      return cached as "system" | "en" | "zh-HK";
    }
    return "system";
  });

  // i18n.init() already resolved the correct language synchronously,
  // so we only need to wait for DB fetch when there's no cache for this user.
  const [isLanguageReady, setIsLanguageReady] = useState(() => {
    if (!user) return true;
    const cached = readLangCache(user.id);
    if (cached && VALID_LANG_VALUES.includes(cached as (typeof VALID_LANG_VALUES)[number])) {
      return true;
    }
    // No cache for this user — block rendering until DB responds
    return false;
  });

  useEffect(() => {
    let controller: AbortController | undefined;
    function syncLanguage() {
      if (!userId) return;
      controller?.abort();
      const request = new AbortController();
      controller = request;

      loadLanguage(userId, request.signal).catch((error: unknown) => {
        if (request.signal.aborted) return;
        setIsLanguageReady(true);
        logError("Failed to load language preference", error);
      });
    }

    async function loadLanguage(userId: string, signal: AbortSignal) {
      // Fetch user's language preference and existence in a single query
      const { data, error } = await supabase
        .from("users")
        .select("id, lang")
        .eq("id", userId)
        .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(8000)]))
        .maybeSingle();
      if (signal.aborted) return;
      setIsLanguageReady(true);
      if (error) return; // Keep cached state on transport/API failure.
      setUserExists(data !== null);
      if (!data) return;

      const raw = data?.lang;
      const validated =
        raw && VALID_LANG_VALUES.includes(raw as (typeof VALID_LANG_VALUES)[number])
          ? (raw as "system" | "en" | "zh-HK")
          : "system";
      setUserPref(validated);

      writeLangCache(userId, validated);
    }

    syncLanguage();
    window.addEventListener("online", syncLanguage);
    return () => {
      controller?.abort();
      window.removeEventListener("online", syncLanguage);
    };
  }, [userId]);

  // Keep a ref of the current preference so the realtime handler can cheaply
  // detect no-op echoes (e.g. the originating device receiving its own update).
  const userPrefRef = useRef(userPreference);
  userPrefRef.current = userPreference;

  // Subscribe to realtime updates of this user's row so language changes made
  // on another device/session are applied live without requiring a reload.
  useEffect(() => {
    if (!userId) {
      setUserExists(null);
      return;
    }

    const channel = supabase
      .channel(`users:lang:${userId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "users",
          filter: `id=eq.${userId}`,
        },
        (payload) => {
          const incoming = payload.new?.lang;
          if (
            !incoming ||
            !VALID_LANG_VALUES.includes(incoming as (typeof VALID_LANG_VALUES)[number])
          ) {
            return;
          }
          const validated = incoming as "system" | "en" | "zh-HK";
          if (validated === userPrefRef.current) return;
          writeLangCache(userId, validated);
          setUserPref(validated);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel).catch((error: unknown) => {
        logError("Failed to remove the language subscription", error);
      });
    };
  }, [userId]);

  const lang = useMemo<"en" | "zh-HK">(() => {
    if (userPreference === "system") return detectBrowserLanguage();
    return userPreference;
  }, [userPreference]);

  // Sync i18next when lang changes (e.g. after setUserPreference)
  useEffect(() => {
    if (isLanguageReady && i18n.language !== lang) {
      i18n.changeLanguage(lang).catch((error: unknown) => {
        logError("Failed to change language", error);
      });
    }
  }, [lang, i18n, isLanguageReady]);

  const setUserPreference = useCallback(
    async (newLang: "system" | "en" | "zh-HK") => {
      if (!userId) throw new Error("User not found");
      if (!VALID_LANG_VALUES.includes(newLang)) throw new Error("Invalid language");

      const { error } = await supabase
        .from("users")
        .update({ lang: newLang })
        .eq("id", userId)
        .select("id")
        .single();
      if (error) throw error;

      writeLangCache(userId, newLang);
      setUserPref(newLang);
    },
    [userId]
  );

  const value = useMemo(
    () => ({ isLanguageReady, userExists, lang, userPreference, setUserPreference }),
    [isLanguageReady, userExists, lang, userPreference, setUserPreference]
  );
  return (
    <LanguageReadyContext.Provider value={value}>
      <ToastProvider>{children}</ToastProvider>
    </LanguageReadyContext.Provider>
  );
}
