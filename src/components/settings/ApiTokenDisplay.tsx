import { useEffect, useId, useRef, useState } from "react";
import { usePagePreview } from "@/components/layout/PagePreviewContext";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { apiAction } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { ShortcutCopyField } from "@/components/settings/ShortcutCopyField";

interface ApiTokenDisplayProps {
  userId: string;
  isRegenerating: boolean;
  onRegeneratingChange: (isRegenerating: boolean) => void;
}

const VISIBLE_CHARS = 5;

export function ApiTokenDisplay({
  userId,
  isRegenerating,
  onRegeneratingChange,
}: ApiTokenDisplayProps) {
  const preview = usePagePreview();
  const { t } = useTranslation("settings");
  const { t: tCommon } = useTranslation("common");
  const { showToast } = useToast();
  const confirmationId = useId();
  const regenerateButton = useRef<HTMLButtonElement>(null);

  const [apiToken, setApiToken] = useState<string | null>(null);
  const [loadingToken, setLoadingToken] = useState(true);
  const [showConfirmation, setShowConfirmation] = useState(false);

  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    void apiAction<string>("token.get", {}, { userId, signal: controller.signal }).then(
      (token) => {
        if (controller.signal.aborted) return;
        setApiToken(token);
        setLoadingToken(false);
      },
      () => {
        if (controller.signal.aborted) return;
        setLoadingToken(false);
        showToast(t("apiToken.loadError"), "error");
      }
    );
    return () => controller.abort();
  }, [userId, showToast, t, preview]);

  function dismissConfirmation() {
    setShowConfirmation(false);
    regenerateButton.current?.focus();
  }

  async function handleRegenerate() {
    onRegeneratingChange(true);
    try {
      const newToken = await apiAction<string>("token.rotate", {}, { userId });
      if (typeof newToken !== "string" || !newToken) throw new Error("No token returned");
      setApiToken(newToken);
      setShowConfirmation(false);
      showToast(t("apiToken.regenerateSuccess"), "success");
    } catch {
      showToast(t("apiToken.regenerateError"), "error");
    } finally {
      onRegeneratingChange(false);
    }
  }

  const displayedToken = apiToken
    ? apiToken.slice(0, Math.min(VISIBLE_CHARS, apiToken.length - 1)) + "••••••••••••"
    : loadingToken && !preview
      ? tCommon("loading")
      : t("apiToken.unavailable");

  return (
    <div className="space-y-3">
      <ShortcutCopyField
        value={isRegenerating ? null : apiToken}
        displayValue={displayedToken}
        copyLabel={t("apiToken.copyToken")}
        successMessage={t("apiToken.copySuccess")}
        errorMessage={t("apiToken.copyError")}
      >
        <Button
          ref={regenerateButton}
          type="button"
          variant="outline"
          className="dark:hover:text-red-500 text-red-600 dark:text-red-400 hover:text-red-500"
          onClick={() => setShowConfirmation(!showConfirmation)}
          disabled={loadingToken || isRegenerating || preview}
          aria-label={t("apiToken.regenerateToken")}
          aria-expanded={showConfirmation}
          aria-controls={showConfirmation ? confirmationId : undefined}
        >
          <RefreshCw className="size-4" aria-hidden="true" />
        </Button>
      </ShortcutCopyField>
      {showConfirmation && (
        <div
          id={confirmationId}
          role="group"
          aria-labelledby={`${confirmationId}-title`}
          className="space-y-3 rounded-lg border border-gray-300 p-3 dark:border-gray-700"
        >
          <p
            id={`${confirmationId}-title`}
            className="font-medium text-gray-900 dark:text-gray-200"
          >
            {t("apiToken.regenerateConfirmTitle")}
          </p>
          <p className="text-sm text-gray-700 dark:text-gray-300">
            {t("apiToken.regenerateConfirmMessage")}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={dismissConfirmation}
              disabled={isRegenerating}
            >
              {tCommon("cancel")}
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={() => void handleRegenerate()}
              isLoading={isRegenerating}
            >
              {t("apiToken.regenerateToken")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
