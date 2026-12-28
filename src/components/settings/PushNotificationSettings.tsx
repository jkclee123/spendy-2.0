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
import { readPushStatus, writePushStatus } from "@/lib/pushStatusCache";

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
  const [display, setDisplay] = useState(() => ({
    enabled: readPushStatus(userId),
    animate: false,
  }));
  const [pending, setPending] = useState(false);
  const lifetime = useRef<AbortSignal>(null);
  const showLoadError = useEffectEvent(() => showToast(t("loadError"), "error"));

  function applySettings(next: PushSettings | null, animate = true) {
    const enabled = next?.enabled ?? false;
    writePushStatus(userId, enabled);
    setDisplay({ enabled, animate });
    setSettings(next);
  }

  const onLoad = useEffectEvent((result: PushSettings) => {
    applySettings(result, display.enabled === undefined);
  });

  useEffect(() => {
    if (!supported || preview) return;

    const controller = new AbortController();
    const { signal } = controller;
    lifetime.current = signal;
    setSettings(undefined);
    setPending(false);
    void getPushSettings(userId).then(
      (result) => {
        if (!signal.aborted) onLoad(result);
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
          applySettings(null);
        } catch (error) {
          // Disabling can remove the browser subscription even when the server request fails.
          if (!signal.aborted) {
            const current = await getPushSettings(userId).catch(() => undefined);
            if (!signal.aborted && current) applySettings(current);
          }
          throw error;
        }
        const current = await getPushSettings(userId);
        if (!signal.aborted) applySettings(current);
      } else if (settings?.applicationServerKey) {
        await enablePushNotifications(settings.registration, settings.applicationServerKey, userId);
        if (!signal.aborted) applySettings({ ...settings, enabled: true });
      } else {
        // The browser can require a fresh gesture after loading the subscription configuration.
        const current = await getPushSettings(userId);
        if (!signal.aborted) applySettings(current);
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

  const checked = supported && display.enabled === true;
  return (
    <Card className="flex items-center justify-between gap-4">
      <CardTitle id={labelId}>{t("title")}</CardTitle>
      <button
        type="button"
        role="switch"
        aria-labelledby={labelId}
        aria-checked={checked}
        aria-busy={busy}
        aria-disabled={preview || busy}
        data-animate={!preview && display.animate}
        className="group flex h-11 w-[63px] shrink-0 items-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-600 dark:focus-visible:outline-green-400 aria-disabled:cursor-default"
        onClick={() => void toggle()}
      >
        <span
          aria-hidden="true"
          className={`relative h-7 w-full rounded-full motion-safe:group-data-[animate=true]:transition-colors motion-safe:group-data-[animate=true]:duration-200 ${
            checked ? "bg-[#34c759] dark:bg-[#30d158]" : "bg-[#b8b8bd] dark:bg-[#8e8e93]"
          }`}
        >
          <span
            className={`absolute left-0.5 top-0.5 h-6 w-9 motion-safe:group-data-[animate=true]:transition-transform motion-safe:group-data-[animate=true]:duration-300 motion-safe:ease-[cubic-bezier(0.2,0.9,0.3,1.12)] ${
              checked ? "translate-x-[23px]" : "translate-x-0"
            }`}
          >
            <span
              className={`block size-full rounded-full bg-white shadow-sm motion-safe:transition-[transform,background-color] motion-safe:duration-150 ${
                checked ? "origin-right" : "origin-left"
              } ${preview || busy ? "" : "motion-safe:group-active:scale-x-125 motion-safe:group-active:bg-white/60 motion-safe:group-active:backdrop-blur-sm"}`}
            />
          </span>
        </span>
      </button>
    </Card>
  );
}
