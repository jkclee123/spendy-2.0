/* eslint-disable no-console -- Supabase captures delivery errors in the Edge Function logs. */
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
// @ts-types="npm:@types/web-push@3.6.4"
import webPush from "npm:web-push@3.6.7";

const messages = {
  en: {
    saved: "Transaction saved",
    failed: "Transaction failed",
    invalidBody: "Invalid JSON body.",
    invalidAmount: "Enter a positive amount.",
    missingCategory: "Category is required.",
    saveError: "Couldn't save the transaction.",
    noName: "No name",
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
    noName: "沒有名稱",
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
  const details = [name || text.noName, amount || text.noAmount, category || text.noCategory]
    .map((value) => value.replace(/\s+/g, " ").slice(0, 120))
    .join(" · ");

  if (outcome.success) return { title: text.saved, body: details };

  return { title: text.failed, body: `${details}\n${text[outcome.reason]}` };
}

function isPushEndpoint(endpoint: string) {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash) {
    return false;
  }
  return (
    url.hostname === "fcm.googleapis.com" ||
    url.hostname === "updates.push.services.mozilla.com" ||
    url.hostname.endsWith(".push.apple.com") ||
    url.hostname.endsWith(".notify.windows.com")
  );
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
  if (error) throw error;
  const subscriptions = data.filter(({ endpoint }) => isPushEndpoint(endpoint));
  if (subscriptions.length === 0) return;

  await Promise.all(
    subscriptions.map(async ({ endpoint, p256dh, auth_key, device_language }) => {
      try {
        const locale = user.lang === "system" ? device_language : user.lang;
        const message = formatMessage(outcome, locale === "zh-HK" ? "zh-HK" : "en");
        const request = webPush.generateRequestDetails(
          { endpoint, keys: { p256dh, auth: auth_key } },
          JSON.stringify(message),
          { vapidDetails, TTL: 300 }
        );
        const response = await fetch(endpoint, {
          method: "POST",
          headers: request.headers as Record<string, string>,
          body: request.body ? new Uint8Array(request.body) : undefined,
          redirect: "error",
          signal: AbortSignal.timeout(5000),
        });
        await response.body?.cancel();
        if (response.status === 404 || response.status === 410) {
          const { error } = await supabase
            .from("push_subscriptions")
            .delete()
            .eq("user_id", user.id)
            .eq("endpoint", endpoint)
            .eq("p256dh", p256dh);
          if (error) throw error;
        } else if (!response.ok) {
          console.warn("Transaction notification rejected by push service", response.status);
        }
      } catch {
        console.warn("Transaction notification could not be sent");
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
  if (!vapidDetails) return;
  const delivery = sendOutcome(supabase, user, outcome, vapidDetails).catch(() => {
    console.warn("Transaction push subscriptions could not be loaded");
  });
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil: (task: Promise<void>) => void } })
    .EdgeRuntime;
  runtime?.waitUntil(delivery);
}
