import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "../../messages/en.json";
import zhHK from "../../messages/zh-HK.json";
import { logError } from "@/lib/logError";

i18n
  .use(initReactI18next)
  .init({
    lng: navigator.language?.startsWith("zh") ? "zh-HK" : "en",
    resources: {
      en: en,
      "zh-HK": zhHK,
    },
    fallbackLng: "en",
    ns: ["common", "charts", "settings", "categories", "transactions", "nav"],
    defaultNS: "common",
    interpolation: {
      escapeValue: false,
    },
  })
  .catch((error: unknown) => {
    logError("Failed to initialize translations", error);
  });

export default i18n;
