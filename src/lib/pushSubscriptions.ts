import { supabase } from "@/lib/supabase";
import { supportsPushNotifications } from "@/lib/pushNotifications";

function pushProvider(endpoint: string) {
  let hostname: string;
  try {
    hostname = new URL(endpoint).hostname;
  } catch {
    return "unknown";
  }

  if (hostname === "fcm.googleapis.com") return "google";
  if (hostname === "updates.push.services.mozilla.com") return "mozilla";
  if (hostname.endsWith(".push.apple.com")) return "apple";
  if (hostname.endsWith(".notify.windows.com")) return "microsoft";
  return "unknown";
}

async function describeSubscription(endpoint: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  const fingerprint = Array.from(new Uint8Array(digest, 0, 6), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return { endpoint, provider: pushProvider(endpoint), fingerprint };
}

type Subscription = Awaited<ReturnType<typeof describeSubscription>>;

async function readInstallationEndpoint() {
  if (!supportsPushNotifications()) return null;

  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration?.active) return null;
    const subscription = await registration.pushManager.getSubscription();
    return subscription?.endpoint ?? null;
  } catch {
    return null;
  }
}

function subscriptionsFor(userId: string) {
  return supabase.from("push_subscriptions").select("endpoint").eq("user_id", userId);
}

async function listEndpoints(userId: string) {
  const endpoints: string[] = [];
  const pageSize = 100;
  const timeout = AbortSignal.timeout(8000);
  let lastEndpoint: string | undefined;

  do {
    const query = subscriptionsFor(userId).order("endpoint").limit(pageSize).abortSignal(timeout);
    const { data, error } = await (lastEndpoint ? query.gt("endpoint", lastEndpoint) : query);
    if (error) throw error;
    endpoints.push(...data.map(({ endpoint }) => endpoint));
    lastEndpoint = data.length === pageSize ? data[pageSize - 1].endpoint : undefined;
  } while (lastEndpoint);

  return endpoints;
}

export async function listPushSubscriptions(userId: string): Promise<{
  current: Subscription | undefined;
  others: Subscription[];
}> {
  const endpoints = await listEndpoints(userId);
  const subscriptions = await Promise.all(endpoints.map(describeSubscription));
  const installationEndpoint = await readInstallationEndpoint();
  return {
    current: subscriptions.find(({ endpoint }) => endpoint === installationEndpoint),
    others: subscriptions.filter(({ endpoint }) => endpoint !== installationEndpoint),
  };
}

export async function removePushSubscription(
  userId: string,
  expectedCurrentEndpoint: string,
  targetEndpoint: string
): Promise<"removed" | "unverified"> {
  if (
    expectedCurrentEndpoint === targetEndpoint ||
    (await readInstallationEndpoint()) !== expectedCurrentEndpoint
  ) {
    return "unverified";
  }

  const timeout = AbortSignal.timeout(8000);
  const { data: current, error: verificationError } = await subscriptionsFor(userId)
    .eq("endpoint", expectedCurrentEndpoint)
    .abortSignal(timeout)
    .maybeSingle();
  if (verificationError) throw verificationError;
  if (current?.endpoint !== expectedCurrentEndpoint) return "unverified";

  // The browser subscription can change while the account lookup is in flight.
  if ((await readInstallationEndpoint()) !== expectedCurrentEndpoint) return "unverified";

  const { data, error } = await supabase
    .from("push_subscriptions")
    .delete()
    .eq("user_id", userId)
    .eq("endpoint", targetEndpoint)
    .select("endpoint")
    .abortSignal(timeout)
    .maybeSingle();
  if (error) throw error;
  if (data?.endpoint !== targetEndpoint) throw new Error("Push subscription was not removed");
  return "removed";
}
