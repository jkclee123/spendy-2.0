import { useEffect, useState } from "react";
import { usePagePreview } from "@/components/layout/PagePreviewContext";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { NotificationHistory } from "./NotificationHistory";
import { PushSubscriptionManager } from "./PushSubscriptionManager";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import {
  disablePushNotifications,
  enablePushNotifications,
  getPushSettings,
  supportsPushNotifications,
} from "@/lib/pushNotifications";

export function PushNotificationSettings({ userId }: { userId: string }) {
  const preview = usePagePreview();
  const { t } = useTranslation("settings", { keyPrefix: "pushNotifications" });
  const needsInstallation =
    (navigator as Navigator & { standalone?: boolean }).standalone === false;
  const supported = !needsInstallation && supportsPushNotifications();
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof getPushSettings>>>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showSubscriptions, setShowSubscriptions] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [denied, setDenied] = useState(() => supported && Notification.permission === "denied");

  useEffect(() => {
    if (!supported || preview) return;
    let active = true;
    void getPushSettings(userId).then(
      (result) => {
        if (active) setSettings(result);
      },
      () => {
        if (active) setFailed(true);
      }
    );
    return () => {
      active = false;
    };
  }, [supported, userId, attempt, preview]);

  async function toggle() {
    if (!settings) return;
    const { enabled, registration, applicationServerKey } = settings;
    setPending(true);
    setFailed(false);
    try {
      if (enabled) {
        await disablePushNotifications(userId);
        setSettings({ ...settings, enabled: false });
        setSettings(await getPushSettings(userId));
      } else if (applicationServerKey) {
        await enablePushNotifications(registration, applicationServerKey, userId);
        setSettings({ ...settings, enabled: true });
      }
    } catch {
      if (Notification.permission === "denied") setDenied(true);
      else setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-gray-600 dark:text-gray-400">{t("description")}</p>
        {needsInstallation && <p className="text-sm">{t("install")}</p>}
        {!needsInstallation && !supported && <p className="text-sm">{t("unsupported")}</p>}
        {supported && denied && <p className="text-sm">{t("denied")}</p>}
        {failed && (
          <p role="alert" className="text-sm">
            {t("error")}
          </p>
        )}
        {supported && !settings && !failed && !denied && (
          <p role="status" className="text-sm">
            {t("loading")}
          </p>
        )}
        {supported &&
          failed &&
          !denied &&
          !settings?.applicationServerKey &&
          !settings?.enabled && (
            <Button
              variant="outline"
              onClick={() => {
                setFailed(false);
                setAttempt((previous) => previous + 1);
              }}
            >
              {t("retry")}
            </Button>
          )}
        {settings && (
          <Button
            variant="outline"
            className="w-full"
            disabled={pending || (!settings.enabled && (denied || !settings.applicationServerKey))}
            onClick={toggle}
          >
            {t(settings.enabled ? "disable" : "enable")}
          </Button>
        )}
        {supported && (
          <Button variant="outline" className="w-full" onClick={() => setShowHistory(true)}>
            {t("history.view")}
          </Button>
        )}
        <Button variant="outline" className="w-full" onClick={() => setShowSubscriptions(true)}>
          {t("subscriptions.view")}
        </Button>
        {showSubscriptions && (
          <PushSubscriptionManager userId={userId} onClose={() => setShowSubscriptions(false)} />
        )}
        {showHistory && <NotificationHistory onClose={() => setShowHistory(false)} />}
      </CardContent>
    </Card>
  );
}
