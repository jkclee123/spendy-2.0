import { apiAction, TRANSACTION_ENDPOINT } from "@/lib/api";

// Display only. Always recheck the browser subscription before allowing changes.
export const lastPushStatus = new Map<string, boolean>();

interface PushSettings {
  registration: ServiceWorkerRegistration;
  enabled: boolean;
  applicationServerKey: Uint8Array<ArrayBuffer> | null;
}

export function supportsPushNotifications(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export async function getPushSettings(userId: string): Promise<PushSettings> {
  const timeout = AbortSignal.timeout(8000);
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => {
      timeout.addEventListener("abort", () => reject(timeout.reason), { once: true });
    }),
  ]);
  const subscription = await registration.pushManager.getSubscription();
  const enabled = subscription
    ? await apiAction<boolean>(
        "push.status",
        { endpoint: subscription.endpoint },
        { userId, signal: timeout }
      )
    : false;

  // A migrated endpoint can still be registered in D1 but bound to the old VAPID key.
  const previousKey = subscription?.options?.applicationServerKey;
  let applicationServerKey: Uint8Array<ArrayBuffer>;
  try {
    applicationServerKey = await getApplicationServerKey(timeout);
  } catch (error) {
    // Keep a registered device removable during a configuration outage.
    if (enabled) return { registration, enabled, applicationServerKey: null };
    throw error;
  }
  if (enabled && subscription) {
    if (
      !previousKey ||
      (previousKey.byteLength === applicationServerKey.length &&
        new Uint8Array(previousKey).every((byte, index) => byte === applicationServerKey[index]))
    ) {
      return { registration, enabled, applicationServerKey };
    }
    await apiAction(
      "push.remove",
      { endpoint: subscription.endpoint },
      { userId, signal: timeout }
    );
  }

  // Reset stale subscriptions before the next user gesture starts a new one.
  if (subscription) {
    if (!(await subscription.unsubscribe())) throw new Error("Couldn't reset push subscription");
    const notifications = await registration.getNotifications();
    notifications.forEach((notification) => notification.close());
  }
  return { registration, enabled: false, applicationServerKey };
}

async function getApplicationServerKey(signal: AbortSignal) {
  const response = await fetch(`${TRANSACTION_ENDPOINT}/push-config`, { signal });
  if (!response.ok) throw new Error("Web Push is unavailable");
  const { publicKey } = await response.json();
  if (typeof publicKey !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(publicKey)) {
    throw new Error("Invalid Web Push public key");
  }

  const key = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), (character) =>
    character.charCodeAt(0)
  );
  if (key.length !== 65 || key[0] !== 4) throw new Error("Invalid Web Push public key");
  return key;
}

export async function enablePushNotifications(
  registration: ServiceWorkerRegistration,
  applicationServerKey: Uint8Array<ArrayBuffer>,
  userId: string
) {
  // Call subscribe before awaiting anything so it runs during the button gesture.
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });
  try {
    const { keys } = subscription.toJSON();
    if (!keys?.p256dh || !keys.auth) throw new Error("Incomplete Web Push subscription");

    await apiAction(
      "push.save",
      {
        endpoint: subscription.endpoint,
        p256dh: keys.p256dh.replace(/=+$/, ""),
        auth_key: keys.auth.replace(/=+$/, ""),
        device_language: navigator.language.startsWith("zh") ? "zh-HK" : "en",
      },
      { userId }
    );
  } catch (error) {
    await subscription.unsubscribe().catch(() => {});
    throw error;
  }
}

export async function disablePushNotifications(userId: string) {
  if (!supportsPushNotifications()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return;

  const subscription = await registration.pushManager.getSubscription();
  try {
    if (!subscription) return;
    await apiAction(
      "push.remove",
      { endpoint: subscription.endpoint },
      { userId, signal: AbortSignal.timeout(4000) }
    );
  } finally {
    try {
      await subscription?.unsubscribe();
    } finally {
      const notifications = await registration.getNotifications();
      notifications.forEach((notification) => notification.close());
    }
  }
}
