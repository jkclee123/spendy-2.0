/* eslint-disable no-console -- Record push delivery outcomes in Worker logs. */
import webPush from "web-push";

import type { Env } from "./env";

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

function getVapid(env: Env) {
  const {
    WEB_PUSH_PUBLIC_KEY: publicKey,
    WEB_PUSH_PRIVATE_KEY: privateKey,
    WEB_PUSH_SUBJECT: subject,
  } = env;
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

export function getPushPublicKey(env: Env) {
  return getVapid(env)?.publicKey ?? null;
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
function formatApplePayload(title: string, body: string, transactionsUrl: string) {
  return JSON.stringify({
    title,
    body,
    web_push: 8030,
    notification: { title, body, navigate: transactionsUrl },
  });
}

export function getPushProvider(endpoint: string) {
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
    headers: Object.entries(request.headers).map(([name, value]) => [name, String(value)]),
    body: request.body ? new Uint8Array(request.body) : undefined,
    // Workers supports manual redirects. Treat 3xx as rejection and never forward credentials.
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
}

async function sendOutcome(
  db: D1Database,
  user: { id: string; lang: string },
  outcome: Outcome,
  vapidDetails: NonNullable<ReturnType<typeof getVapid>>,
  transactionsUrl: string
) {
  const { results: subscriptions } = await db
    .prepare(
      "SELECT endpoint, p256dh, auth_key, device_language FROM push_subscriptions WHERE user_id = ?"
    )
    .bind(user.id)
    .all<{ endpoint: string; p256dh: string; auth_key: string; device_language: string }>();

  await Promise.all(
    subscriptions.map(async ({ endpoint, p256dh, auth_key, device_language }) => {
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
          payload = formatApplePayload(title, body, transactionsUrl);
          if (encoder.encode(payload).byteLength > maxPushPlaintextBytes) {
            // Keep the localized outcome when duplicated details and JSON escaping exceed the limit.
            const fallbackBody = outcome.success ? "" : messages[language][outcome.reason];
            payload = formatApplePayload(title, fallbackBody, transactionsUrl);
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
          await db
            .prepare(
              `DELETE FROM push_subscriptions
               WHERE user_id = ? AND endpoint = ? AND p256dh = ? AND auth_key = ?`
            )
            .bind(user.id, endpoint, p256dh, auth_key)
            .run();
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

export async function notifyTransactionOutcome(
  env: Env,
  user: { id: string; lang: string },
  outcome: Outcome,
  origin: string
) {
  const vapidDetails = getVapid(env);
  if (!vapidDetails) return;

  try {
    await sendOutcome(env.DB, user, outcome, vapidDetails, new URL("/transactions", origin).href);
  } catch {
    console.error("Transaction push processing failed");
  }
}
