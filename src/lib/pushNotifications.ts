import { supabase } from "@/lib/supabase";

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
    ? await supabase
        .from("push_subscriptions")
        .select("endpoint")
        .eq("user_id", userId)
        .eq("endpoint", subscription.endpoint)
        .abortSignal(timeout)
        .maybeSingle()
        .then(({ data, error }) => {
          if (error) throw error;
          return data !== null;
        })
    : false;

  // An existing subscription can be disabled even if push setup is unavailable.
  if (enabled) return { registration, enabled, applicationServerKey: null };

  const url = `${import.meta.env.VITE_SUPABASE_URL.replace(/\/$/, "")}/functions/v1/create-transaction/push-config`;
  const response = await fetch(url, { signal: timeout });
  if (!response.ok) throw new Error("Web Push is unavailable");
  const { publicKey } = await response.json();
  if (typeof publicKey !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(publicKey)) {
    throw new Error("Invalid Web Push public key");
  }

  const applicationServerKey = Uint8Array.from(
    atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")),
    (character) => character.charCodeAt(0)
  );
  // A service worker registration belongs to the browser, not the account.
  // Don't try to upsert a previous user's endpoint through owner-only RLS.
  if (subscription) {
    if (!(await subscription.unsubscribe())) throw new Error("Couldn't reset push subscription");
    const notifications = await registration.getNotifications();
    notifications.forEach((notification) => notification.close());
  }
  return { registration, enabled, applicationServerKey };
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

    const { error } = await supabase.from("push_subscriptions").upsert({
      endpoint: subscription.endpoint,
      user_id: userId,
      p256dh: keys.p256dh.replace(/=+$/, ""),
      auth_key: keys.auth.replace(/=+$/, ""),
      device_language: navigator.language.startsWith("zh") ? "zh-HK" : "en",
    });
    if (error) throw error;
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
    const { error } = await supabase
      .from("push_subscriptions")
      .delete()
      .eq("user_id", userId)
      .eq("endpoint", subscription.endpoint)
      .abortSignal(AbortSignal.timeout(4000));
    if (error) throw error;
  } finally {
    try {
      await subscription?.unsubscribe();
    } finally {
      const notifications = await registration.getNotifications();
      notifications.forEach((notification) => notification.close());
    }
  }
}
