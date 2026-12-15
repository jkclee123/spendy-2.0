export interface NotificationEntry {
  id: string;
  receivedAt: number;
  status: "received" | "invalid" | "accepted" | "failed";
  displayAt?: number;
  error?: string;
  openedAt?: number;
}

export async function requestNotificationHistory(action: "read" | "clear") {
  const registration = await navigator.serviceWorker.getRegistration();
  const worker = registration?.active;
  if (!worker) throw new Error("No active service worker");

  const { port1, port2 } = new MessageChannel();
  return new Promise<NotificationEntry[]>((resolve, reject) => {
    // An older worker may still be active during an app update.
    const timeout = window.setTimeout(() => reject(new Error("History unavailable")), 5000);
    port1.onmessage = ({ data }) => {
      window.clearTimeout(timeout);
      if (Array.isArray(data?.entries)) resolve(data.entries);
      else reject(new Error("History unavailable"));
    };
    worker.postMessage({ type: `notification-history-${action}` }, [port2]);
  }).finally(() => port1.close());
}

export function formatNotificationLog(
  entries: NotificationEntry[],
  permission: NotificationPermission,
  subscription: string
) {
  return JSON.stringify(
    {
      capturedAt: new Date().toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      permission,
      subscription,
      notifications: entries.map(({ id, receivedAt, status, displayAt, error, openedAt }) => ({
        id,
        receivedAt: new Date(receivedAt).toISOString(),
        status,
        displayAt: displayAt && new Date(displayAt).toISOString(),
        error,
        openedAt: openedAt && new Date(openedAt).toISOString(),
      })),
    },
    null,
    2
  );
}
