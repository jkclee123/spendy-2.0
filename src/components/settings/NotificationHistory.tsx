import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Copy, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import {
  formatNotificationLog,
  requestNotificationHistory,
  type NotificationEntry,
} from "@/lib/notificationHistory";

export function NotificationHistory({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation("settings", { keyPrefix: "pushNotifications.history" });
  const { showToast } = useToast();
  const [entries, setEntries] = useState<NotificationEntry[]>();
  const [permission, setPermission] = useState(Notification.permission);
  const [subscription, setSubscription] = useState<"active" | "inactive" | "unknown">("unknown");
  const [failed, setFailed] = useState(false);
  const [clearing, setClearing] = useState(false);
  const revision = useRef(0);

  useEffect(() => {
    let active = true;
    function refresh() {
      const current = ++revision.current;
      void requestNotificationHistory("read").then(
        (result) => {
          if (!active || current !== revision.current) return;
          setEntries(result);
          setFailed(false);
        },
        () => {
          if (active && current === revision.current) setFailed(true);
        }
      );
    }
    function refreshDevice() {
      if (document.hidden) return;
      refresh();
      setPermission(Notification.permission);
      void navigator.serviceWorker
        .getRegistration()
        .then((registration) => registration?.pushManager.getSubscription())
        .then((result) => {
          if (active) setSubscription(result ? "active" : "inactive");
        })
        .catch(() => {
          if (active) setSubscription("unknown");
        });
    }
    function onMessage(event: MessageEvent) {
      if (event.data?.type === "notification-history-changed") refresh();
    }
    refreshDevice();
    navigator.serviceWorker.addEventListener("message", onMessage);
    navigator.serviceWorker.addEventListener("controllerchange", refreshDevice);
    document.addEventListener("visibilitychange", refreshDevice);
    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener("message", onMessage);
      navigator.serviceWorker.removeEventListener("controllerchange", refreshDevice);
      document.removeEventListener("visibilitychange", refreshDevice);
    };
  }, []);

  async function copy() {
    if (!entries) return;
    try {
      await navigator.clipboard.writeText(formatNotificationLog(entries, permission, subscription));
      showToast(t("copied"), "success");
    } catch {
      showToast(t("copyFailed"), "error");
    }
  }

  async function clear() {
    if (!window.confirm(t("confirmClear"))) return;
    setClearing(true);
    const current = ++revision.current;
    try {
      const result = await requestNotificationHistory("clear");
      if (current === revision.current) setEntries(result);
    } catch {
      showToast(t("clearFailed"), "error");
    } finally {
      setClearing(false);
    }
  }

  const timestamp = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "medium",
    hour12: false,
  });

  return (
    <Modal isOpen onClose={onClose} title={t("title")}>
      <div className="space-y-4 text-sm text-gray-900 dark:text-gray-200">
        <dl className="grid grid-cols-[1fr_auto] gap-2">
          <dt>{t("permission")}</dt>
          <dd className="text-right font-medium">{t(permission)}</dd>
          <dt>{t("subscription")}</dt>
          <dd className="text-right font-medium">{t(subscription)}</dd>
        </dl>
        <p className="text-gray-600 dark:text-gray-400">{t("description")}</p>
        {failed ? (
          <p role="alert">{t("unavailable")}</p>
        ) : !entries ? (
          <p role="status">{t("loading")}</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" className="grow text-sm" onClick={copy} disabled={clearing}>
                <Copy size={16} />
                {t("copy")}
              </Button>
              <Button
                variant="outline"
                className="grow text-sm"
                onClick={clear}
                disabled={clearing || !entries.length}
              >
                <Trash2 size={16} />
                {t("clear")}
              </Button>
            </div>
            {!entries.length && <p>{t("empty")}</p>}
            <ol className="max-h-[45dvh] divide-y divide-gray-200 overflow-y-auto overscroll-contain dark:divide-gray-700">
              {entries.map((entry) => (
                <li key={entry.id} className="space-y-1 py-3 first:pt-0">
                  <p className="font-medium">
                    {t("received")} · {timestamp.format(entry.receivedAt)}
                  </p>
                  {entry.status !== "received" && (
                    <p
                      className={
                        entry.status === "accepted"
                          ? "text-green-700 dark:text-green-400"
                          : "text-red-600 dark:text-red-400"
                      }
                    >
                      {t(entry.status)}
                      {entry.error && ` (${entry.error})`}
                      {entry.displayAt && ` · ${timestamp.format(entry.displayAt)}`}
                    </p>
                  )}
                  {entry.openedAt && (
                    <p>
                      {t("opened")} · {timestamp.format(entry.openedAt)}
                    </p>
                  )}
                  <code className="block break-all text-xs text-gray-500 dark:text-gray-400">
                    {entry.id}
                  </code>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </Modal>
  );
}
