import { apiAction } from "@/lib/api";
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

export async function listPushSubscriptions(userId: string): Promise<{
  current: Subscription | undefined;
  others: Subscription[];
}> {
  const endpoints = await apiAction<string[]>(
    "push.list",
    {},
    {
      userId,
      signal: AbortSignal.timeout(8000),
    }
  );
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

  const signal = AbortSignal.timeout(8000);
  const endpoints = await apiAction<string[]>("push.list", {}, { userId, signal });
  if (!endpoints.includes(expectedCurrentEndpoint)) return "unverified";

  // The installation can change while the account lookup is in flight.
  if ((await readInstallationEndpoint()) !== expectedCurrentEndpoint) return "unverified";

  const removed = await apiAction<boolean>(
    "push.remove",
    { endpoint: targetEndpoint, currentEndpoint: expectedCurrentEndpoint },
    { userId, signal }
  );
  return removed ? "removed" : "unverified";
}
