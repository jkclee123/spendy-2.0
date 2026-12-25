import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy, Download } from "lucide-react";
import { TRANSACTION_ENDPOINT } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";

export function IosShortcutDownload() {
  const { t } = useTranslation("settings");
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copyShortcutUrl() {
    try {
      await navigator.clipboard.writeText(
        new URL(TRANSACTION_ENDPOINT, window.location.origin).href
      );
      setCopied(true);
    } catch {
      showToast(t("iosShortcut.api.copyError"), "error");
    }
  }

  const shortcuts = [
    { id: "api", name: "Spendy API", icon: null },
    { id: "octopus", name: "Spendy Octopus", icon: "/icons/wallet.png" },
    { id: "messages", name: "Spendy Messages", icon: "/icons/messages.png" },
  ] as const;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("iosShortcut.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-gray-600 dark:text-gray-400">{t("iosShortcut.description")}</p>

        <div className="space-y-4">
          {shortcuts.map(({ id, name, icon }) => (
            <div key={id} className="space-y-2">
              <a
                href={`/shortcuts/spendy-${id}.shortcut`}
                download={`${name}.shortcut`}
                className="inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-500 px-3 py-2 text-sm min-h-[44px] w-full border border-gray-400 dark:border-gray-500 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:border-black hover:text-black dark:hover:border-gray-400 dark:hover:text-white"
              >
                {icon ? (
                  <img
                    src={icon}
                    alt=""
                    width={24}
                    height={24}
                    className="h-6 w-6 shrink-0 rounded-md object-contain"
                  />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                {t(`iosShortcut.${id}.downloadButton`)}
              </a>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {t(`iosShortcut.${id}.description`)}
              </p>
              {id === "api" && (
                <Button variant="outline" className="w-full" onClick={() => void copyShortcutUrl()}>
                  {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                  <span aria-live="polite">
                    {t(copied ? "iosShortcut.api.copied" : "iosShortcut.api.copyUrl")}
                  </span>
                </Button>
              )}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
