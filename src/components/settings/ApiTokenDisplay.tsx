import { useState, useEffect } from "react";
import { usePagePreview } from "@/components/layout/PagePreviewContext";
import { useTranslation } from "react-i18next";
import { Check, Copy, RefreshCw } from "lucide-react";
import { apiAction } from "@/lib/api";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

interface ApiTokenDisplayProps {
  userId: string;
}

/**
 * Component for displaying and managing API token
 * - Copy token to clipboard
 * - Regenerate token with confirmation
 */
export function ApiTokenDisplay({ userId }: ApiTokenDisplayProps) {
  const preview = usePagePreview();
  const { t } = useTranslation("settings");
  const { t: tCommon } = useTranslation("common");
  const { showToast } = useToast();

  const [apiToken, setApiToken] = useState<string | null>(null);
  const [loadingToken, setLoadingToken] = useState(true);
  const [showRegenerateModal, setShowRegenerateModal] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!userId || preview) return;
    const controller = new AbortController();
    void apiAction<string>("token.get", {}, { userId, signal: controller.signal }).then(
      (token) => {
        if (controller.signal.aborted) return;
        setApiToken(token);
        setLoadingToken(false);
      },
      () => {
        if (controller.signal.aborted) return;
        setApiToken(null);
        setLoadingToken(false);
        showToast(t("apiToken.loadError"), "error");
      }
    );
    return () => controller.abort();
  }, [userId, showToast, t, preview]);

  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timeout);
  }, [copied]);

  const handleCopyToken = async () => {
    if (!apiToken) return;
    try {
      await navigator.clipboard.writeText(apiToken);
      setCopied(true);
    } catch {
      showToast(t("apiToken.copyError"), "error");
    }
  };

  const handleRegenerate = async () => {
    setIsRegenerating(true);
    try {
      const newToken = await apiAction<string>("token.rotate", {}, { userId });
      if (typeof newToken !== "string") throw new Error("No token returned");
      setApiToken(newToken);
      setCopied(false);
      setShowRegenerateModal(false);
      showToast(t("apiToken.regenerateSuccess"), "success");
    } catch {
      showToast(t("apiToken.regenerateError"), "error");
    } finally {
      setIsRegenerating(false);
    }
  };

  const VISIBLE_CHARS = 5;
  const getDisplayToken = () => {
    if (!apiToken || apiToken.length <= VISIBLE_CHARS) return t("apiToken.unavailable");
    return apiToken.slice(0, VISIBLE_CHARS) + "*".repeat(apiToken.length - VISIBLE_CHARS);
  };

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t("apiToken.title")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("apiToken.description")}</p>

          {/* Token Display */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <code className="flex-1 min-w-0 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 px-3 py-2 text-sm font-mono truncate whitespace-nowrap text-gray-900 dark:text-gray-200">
                {getDisplayToken()}
              </code>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleCopyToken()}
                disabled={!apiToken || apiToken.length <= VISIBLE_CHARS}
                aria-label={t("apiToken.copyToken")}
              >
                {copied ? (
                  <Check className="h-4 w-4 text-green-500" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </Button>
            </div>

            {/* Regenerate Button */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowRegenerateModal(true)}
              disabled={loadingToken || isRegenerating}
              className="w-full"
            >
              <RefreshCw className="h-4 w-4 mr-2" />
              {t("apiToken.regenerateToken")}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Regenerate Confirmation Modal */}
      <Modal
        isOpen={showRegenerateModal}
        onClose={() => setShowRegenerateModal(false)}
        title={t("apiToken.regenerateConfirmTitle")}
        size="md"
      >
        <div className="space-y-4">
          <p className="text-gray-700 dark:text-gray-300">
            {t("apiToken.regenerateConfirmMessage")}
          </p>
          <div className="flex gap-3 justify-end">
            <Button
              variant="outline"
              onClick={() => setShowRegenerateModal(false)}
              disabled={isRegenerating}
            >
              {tCommon("cancel")}
            </Button>
            <Button
              variant="danger"
              onClick={() => void handleRegenerate()}
              isLoading={isRegenerating}
            >
              {t("apiToken.regenerateToken")}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
