import {
  type ReactNode,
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
import { apiAction } from "@/lib/api";
import { useDataRefresh } from "@/lib/DataEvents";
import { VALID_LANG_VALUES } from "@/hooks/useLanguage";
import { readLangCache, writeLangCache } from "@/lib/langCache";
import { ToastProvider } from "@/components/ui/Toast";
import { logError } from "@/lib/logError";

type Preference = (typeof VALID_LANG_VALUES)[number];

interface LanguageReadyContextValue {
  isLanguageReady: boolean;
  lang: "en" | "zh-HK";
  userPreference: Preference;
  setUserPreference: (lang: Preference) => Promise<void>;
}

function detectBrowserLanguage(): "en" | "zh-HK" {
  return navigator.language?.startsWith("zh") ? "zh-HK" : "en";
}

function isPreference(value: unknown): value is Preference {
  return VALID_LANG_VALUES.some((lang) => lang === value);
}

const LanguageReadyContext = createContext<LanguageReadyContextValue>({
  isLanguageReady: false,
  lang: detectBrowserLanguage(),
  userPreference: "system",
  setUserPreference: async () => {},
});

export function useLanguageReady() {
  return useContext(LanguageReadyContext);
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  const { user, offlineUserId } = useAuth();
  const userId = user?.id;
  const cacheId = userId ?? offlineUserId;
  const [cached] = useState(() => (cacheId ? readLangCache(cacheId) : null));
  const [userPreference, setUserPref] = useState<Preference>(
    isPreference(cached) ? cached : "system"
  );
  const [isLanguageReady, setIsLanguageReady] = useState(!userId || isPreference(cached));
  const request = useRef<AbortController | undefined>(undefined);
  const saves = useRef({ version: 0 });

  const syncLanguage = useCallback(() => {
    if (!userId) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    void apiAction<string>("language.get", {}, { userId, signal })
      .then((raw) => {
        if (controller.signal.aborted) return;
        const validated = isPreference(raw) ? raw : "system";
        setUserPref(validated);
        writeLangCache(userId, validated);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) logError("Failed to load language preference", error);
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLanguageReady(true);
      });
  }, [userId]);

  useEffect(() => {
    const session = saves.current;
    syncLanguage();
    return () => {
      request.current?.abort();
      session.version++;
    };
  }, [syncLanguage]);
  useDataRefresh(syncLanguage);

  const lang = userPreference === "system" ? detectBrowserLanguage() : userPreference;
  useEffect(() => {
    if (isLanguageReady && i18n.language !== lang) {
      i18n.changeLanguage(lang).catch((error: unknown) => {
        logError("Failed to change language", error);
      });
    }
  }, [lang, i18n, isLanguageReady]);

  const setUserPreference = useCallback(
    async (newLang: Preference) => {
      if (!userId) throw new Error("User not found");
      if (!isPreference(newLang)) throw new Error("Invalid language");
      const session = saves.current;
      const version = ++session.version;
      await apiAction("language.set", { lang: newLang }, { userId });
      if (version !== session.version) return;
      request.current?.abort();
      writeLangCache(userId, newLang);
      setUserPref(newLang);
      setIsLanguageReady(true);
    },
    [userId]
  );

  const value = useMemo(
    () => ({ isLanguageReady, lang, userPreference, setUserPreference }),
    [isLanguageReady, lang, userPreference, setUserPreference]
  );
  return (
    <LanguageReadyContext.Provider value={value}>
      <ToastProvider>{children}</ToastProvider>
    </LanguageReadyContext.Provider>
  );
}
