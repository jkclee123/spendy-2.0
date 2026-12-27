import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePagePreview } from "@/components/layout/PagePreviewContext";
import { Card, CardTitle } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import {
  disablePushNotifications,
  enablePushNotifications,
  getPushSettings,
  supportsPushNotifications,
} from "@/lib/pushNotifications";

type PushSettings = Awaited<ReturnType<typeof getPushSettings>>;

export function PushNotificationSettings({ userId }: { userId: string }) {
  const preview = usePagePreview();
  const { t } = useTranslation("settings", { keyPrefix: "pushNotifications" });
  const { showToast } = useToast();
  const labelId = useId();
  const needsInstallation =
    (navigator as Navigator & { standalone?: boolean }).standalone === false;
  const supported = !needsInstallation && supportsPushNotifications();

  const [settings, setSettings] = useState<PushSettings | null>();
  const [pending, setPending] = useState(false);
  const lifetime = useRef<AbortSignal>(null);
  const showLoadError = useEffectEvent(() => showToast(t("loadError"), "error"));

  useEffect(() => {
    if (!supported || preview) return;

    const controller = new AbortController();
    const { signal } = controller;
    lifetime.current = signal;
    setSettings(undefined);
    setPending(false);
    void getPushSettings(userId).then(
      (result) => {
        if (!signal.aborted) setSettings(result);
      },
      () => {
        if (signal.aborted) return;
        setSettings(null);
        showLoadError();
      }
    );
    return () => controller.abort();
  }, [preview, supported, userId]);

  const enabled = !preview && supported && settings?.enabled === true;
  const busy = !preview && supported && (settings === undefined || pending);

  async function toggle() {
    if (preview || busy) return;
    if (needsInstallation) {
      showToast(t("install"), "info");
      return;
    }
    if (!supported) {
      showToast(t("unsupported"), "info");
      return;
    }
    if (!enabled && Notification.permission === "denied") {
      showToast(t("denied"), "warning");
      return;
    }

    const signal = lifetime.current;
    if (!signal || signal.aborted) return;

    setPending(true);
    try {
      if (enabled) {
        try {
          await disablePushNotifications(userId);
          if (signal.aborted) return;
          setSettings(null);
        } catch (error) {
          // Disabling can remove the browser subscription even when the server request fails.
          if (!signal.aborted) {
            const current = await getPushSettings(userId).catch(() => undefined);
            if (!signal.aborted && current) setSettings(current);
          }
          throw error;
        }
        const current = await getPushSettings(userId);
        if (!signal.aborted) setSettings(current);
      } else if (settings?.applicationServerKey) {
        await enablePushNotifications(settings.registration, settings.applicationServerKey, userId);
        if (!signal.aborted) setSettings({ ...settings, enabled: true });
      } else {
        // The browser can require a fresh gesture after loading the subscription configuration.
        const current = await getPushSettings(userId);
        if (!signal.aborted) setSettings(current);
      }
    } catch {
      if (!signal.aborted) {
        if (!enabled && Notification.permission === "denied") {
          showToast(t("denied"), "warning");
        } else {
          showToast(t(enabled || settings?.applicationServerKey ? "error" : "loadError"), "error");
        }
      }
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  return (
    <Card className="flex items-center justify-between gap-4">
      <CardTitle id={labelId}>{t("title")}</CardTitle>
      <button
        type="button"
        role="switch"
        aria-labelledby={labelId}
        aria-checked={enabled}
        aria-busy={busy}
        aria-disabled={preview || busy}
        className="flex h-11 w-[52px] shrink-0 items-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-600 dark:focus-visible:outline-green-400 aria-disabled:cursor-default aria-disabled:opacity-60"
        onClick={() => void toggle()}
      >
        <span
          aria-hidden="true"
          className={`relative h-8 w-full rounded-full motion-safe:transition-colors motion-safe:duration-200 ${
            enabled ? "bg-green-600" : "bg-gray-500"
          }`}
        >
          <span
            className={`absolute left-1 top-1 size-6 rounded-full bg-white shadow-sm motion-safe:transition-transform motion-safe:duration-200 ${
              enabled ? "translate-x-5" : "translate-x-0"
            }`}
          />
        </span>
      </button>
    </Card>
  );
}
