/* eslint-disable no-console -- Supabase captures delivery diagnostics in the Edge Function logs. */
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
// @ts-types="npm:@types/web-push@3.6.4"
import webPush from "npm:web-push@3.6.7";

const transactionsUrl = "https://spendy2.vercel.app/transactions";
// RFC 8291 leaves 3993 bytes of plaintext after aes128gcm overhead.
const maxPushPlaintextBytes = 3993;
const encoder = new TextEncoder();

const messages = {
  en: {
    saved: "Transaction saved",
    failed: "Transaction failed",
    invalidBody: "Invalid JSON body.",
    invalidAmount: "Enter a positive amount.",
    missingCategory: "Category is required.",
    saveError: "Couldn't save the transaction.",
    noAmount: "No amount",
    noCategory: "No category",
  },
  "zh-HK": {
    saved: "記錄已儲存",
    failed: "記錄失敗",
    invalidBody: "JSON 格式無效。",
    invalidAmount: "請輸入大於零的金額。",
    missingCategory: "請提供類別。",
    saveError: "無法儲存記錄。",
    noAmount: "沒有金額",
    noCategory: "沒有類別",
  },
};

export interface SubmittedDetails {
  amount?: string;
  name?: string | null;
  category?: string | null;
}

export type FailureReason = "invalidBody" | "invalidAmount" | "missingCategory" | "saveError";

type Outcome =
  | { success: true; details: SubmittedDetails }
  | { success: false; reason: FailureReason; details: SubmittedDetails };

function getVapid() {
  const publicKey = Deno.env.get("WEB_PUSH_PUBLIC_KEY");
  const privateKey = Deno.env.get("WEB_PUSH_PRIVATE_KEY");
  const subject = Deno.env.get("WEB_PUSH_SUBJECT");
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

export function getPushPublicKey() {
  return getVapid()?.publicKey ?? null;
}

function formatMessage(outcome: Outcome, language: "en" | "zh-HK") {
  const text = messages[language];
  const { name, amount, category } = outcome.details;
  const fields = [category || text.noCategory, amount || text.noAmount];
  if (name) fields.push(name);
  const details = fields.map((value) => value.replace(/\s+/g, " ").slice(0, 120)).join(" · ");

  if (outcome.success) return { title: text.saved, body: details };

  return { title: text.failed, body: `${details}\n${text[outcome.reason]}` };
}

// Keep top-level fields for older browsers and let supported Apple devices display directly.
function formatApplePayload(title: string, body: string) {
  return JSON.stringify({
    title,
    body,
    web_push: 8030,
    notification: { title, body, navigate: transactionsUrl },
  });
}

function getPushProvider(endpoint: string) {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash) {
    return null;
  }
  if (url.hostname === "fcm.googleapis.com") return "google";
  if (url.hostname === "updates.push.services.mozilla.com") return "mozilla";
  if (url.hostname.endsWith(".push.apple.com")) return "apple";
  if (url.hostname.endsWith(".notify.windows.com")) return "microsoft";
  return null;
}

function preparePush(
  subscription: { endpoint: string; p256dh: string; auth_key: string },
  payload: string,
  vapidDetails: NonNullable<ReturnType<typeof getVapid>>
) {
  const { endpoint, p256dh, auth_key } = subscription;
  return webPush.generateRequestDetails({ endpoint, keys: { p256dh, auth: auth_key } }, payload, {
    vapidDetails,
    TTL: 300,
    urgency: "high",
  });
}

function sendPush(endpoint: string, request: ReturnType<typeof preparePush>) {
  return fetch(endpoint, {
    method: "POST",
    headers: request.headers as Record<string, string>,
    body: request.body ? new Uint8Array(request.body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
}

async function sendOutcome(
  supabase: SupabaseClient,
  user: { id: string; lang: string },
  outcome: Outcome,
  vapidDetails: NonNullable<ReturnType<typeof getVapid>>
) {
  const { data, error } = await supabase
    .from("push_subscriptions")
    .select("endpoint, p256dh, auth_key, device_language")
    .eq("user_id", user.id);
  if (error) {
    console.error("Transaction push subscription lookup failed");
    return;
  }
  if (data.length === 0) {
    console.warn("Transaction push skipped because no subscriptions were found");
    return;
  }

  await Promise.all(
    data.map(async ({ endpoint, p256dh, auth_key, device_language }) => {
      const provider = getPushProvider(endpoint);
      if (!provider) {
        console.warn("Transaction push skipped because the subscription endpoint is unsupported");
        return;
      }

      let stage = "prepare request";
      try {
        const locale = user.lang === "system" ? device_language : user.lang;
        const language = locale === "zh-HK" ? "zh-HK" : "en";
        const { title, body } = formatMessage(outcome, language);
        let payload = JSON.stringify({ title, body });
        if (provider === "apple") {
          payload = formatApplePayload(title, body);
          if (encoder.encode(payload).byteLength > maxPushPlaintextBytes) {
            // Keep the localized outcome when duplicated details and JSON escaping exceed the limit.
            const fallbackBody = outcome.success ? "" : messages[language][outcome.reason];
            payload = formatApplePayload(title, fallbackBody);
          }
        }
        const request = preparePush({ endpoint, p256dh, auth_key }, payload, vapidDetails);
        stage = "send request";
        const response = await sendPush(endpoint, request);
        if (response.ok) {
          console.info(`Transaction push accepted by ${provider} (HTTP ${response.status})`);
        } else if (response.status === 404 || response.status === 410) {
          console.warn(
            `Transaction push subscription expired at ${provider} (HTTP ${response.status})`
          );
        } else {
          console.warn(`Transaction push rejected by ${provider} (HTTP ${response.status})`);
        }

        stage = "close response";
        await response.body?.cancel();
        if (response.status === 404 || response.status === 410) {
          stage = "remove expired subscription";
          const { error } = await supabase
            .from("push_subscriptions")
            .delete()
            .eq("user_id", user.id)
            .eq("endpoint", endpoint)
            .eq("p256dh", p256dh);
          if (error) throw error;
        }
      } catch (error) {
        const timedOut = error instanceof DOMException && error.name === "TimeoutError";
        console.error(
          `Transaction push ${timedOut ? "timed out" : "failed"} at ${provider} during ${stage}`
        );
      }
    })
  );
}

export function notifyTransactionOutcome(
  supabase: SupabaseClient,
  user: { id: string; lang: string },
  outcome: Outcome
) {
  const vapidDetails = getVapid();
  if (!vapidDetails) {
    console.warn("Transaction push skipped because Web Push configuration is incomplete");
    return;
  }
  const delivery = sendOutcome(supabase, user, outcome, vapidDetails).catch(() => {
    console.error("Transaction push processing failed");
  });
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil: (task: Promise<void>) => void } })
    .EdgeRuntime;
  runtime?.waitUntil(delivery);
}
