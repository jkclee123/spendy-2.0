import { useEffect, useEffectEvent } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/components/ui/Toast";

export function ChartRetry({ failed, retry }: { failed: boolean; retry: () => void }) {
  const { t } = useTranslation("charts");
  const { showToast } = useToast();

  const showLoadError = useEffectEvent(() => showToast(t("loadError"), "error"));
  useEffect(() => {
    if (failed) showLoadError();
  }, [failed]);

  if (!failed) return null;

  return (
    <div className="flex justify-center">
      <button
        type="button"
        className="flex size-11 items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800"
        aria-label={t("common:retry")}
        onClick={retry}
      >
        <RefreshCw className="size-5" aria-hidden="true" />
      </button>
    </div>
  );
}
