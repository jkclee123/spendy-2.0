import { createShortcutTransaction } from "./data";
import type { Env } from "./env";
import {
  getPushProvider,
  getPushPublicKey,
  notifyTransactionOutcome,
  type FailureReason,
  type SubmittedDetails,
} from "./push";
import { getApiToken, hashApiToken, rotateApiToken, tokenPattern } from "./tokens";

const shortcutPath = "/functions/v1/create-transaction";
const bearerPattern = new RegExp(`^Bearer (${tokenPattern})$`, "i");
const rateLimit = 60;
const rateWindowMs = 60_000;
const maxBodyBytes = 4096;
const displayAmount = new Intl.NumberFormat("en-US", {
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

interface ShortcutAuthorization {
  user_id: string;
  lang: string;
  request_count: number;
  window_start: number;
}

async function authorizeShortcut(db: D1Database, token: string) {
  const hash = await hashApiToken(token);
  return db
    .prepare(
      `INSERT INTO shortcut_rate_limits (user_id, window_start, request_count)
       SELECT u.id, ?2, 1 FROM api_tokens AS t
       JOIN users AS u ON u.id = t.user_id
       JOIN allowed_emails AS e ON e.normalized_email = lower(trim(u.email))
       WHERE t.token_hash = ?1
       ON CONFLICT (user_id) DO UPDATE SET
         request_count = CASE WHEN window_start <= ?2 - ?3 THEN 1
                              ELSE min(?4, request_count + 1) END,
         window_start = CASE WHEN window_start <= ?2 - ?3 THEN ?2 ELSE window_start END
       RETURNING user_id,
         (SELECT lang FROM users WHERE id = shortcut_rate_limits.user_id) AS lang,
         request_count, window_start`
    )
    .bind(hash, Date.now(), rateWindowMs, rateLimit + 1)
    .first<ShortcutAuthorization>();
}

async function readBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "";
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBodyBytes) {
        void reader.cancel().catch(() => {});
        return undefined;
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

export async function shortcut(
  request: Request,
  env: Env,
  ctx: Pick<ExecutionContext, "waitUntil">,
  changed: (userId: string) => Promise<void>
): Promise<Response> {
  const url = new URL(request.url);
  const appOrigin = env.APP_ORIGIN || url.origin;
  if (url.pathname === `${shortcutPath}/push-config` && request.method === "GET") {
    const publicKey = getPushPublicKey(env);
    return Response.json(publicKey ? { publicKey } : { error: "Web Push is unavailable" }, {
      status: publicKey ? 200 : 503,
      headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
    });
  }
  if (url.pathname !== shortcutPath && url.pathname !== `${shortcutPath}/`) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const apiToken = request.headers.get("Authorization")?.match(bearerPattern)?.[1];
  let authorization: ShortcutAuthorization | null = null;
  if (apiToken) {
    try {
      authorization = await authorizeShortcut(env.DB, apiToken);
    } catch {
      return Response.json({ error: "Transaction service unavailable" }, { status: 503 });
    }
  }
  if (!authorization) {
    return Response.json({ error: "Invalid or missing API token" }, { status: 401 });
  }

  const { user_id: userId, lang, request_count: count, window_start: windowStart } = authorization;
  const user = { id: userId, lang };
  const resetAt = windowStart + rateWindowMs;
  const headers = {
    "X-RateLimit-Limit": String(rateLimit),
    "X-RateLimit-Remaining": String(Math.max(0, rateLimit - count)),
    "X-RateLimit-Reset": String(resetAt),
  };
  if (count > rateLimit) {
    return Response.json(
      { error: "Rate limit exceeded. Try again later." },
      {
        status: 429,
        headers: {
          ...headers,
          "Retry-After": String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))),
        },
      }
    );
  }

  function failed(status: number, error: string, reason: FailureReason, details: SubmittedDetails) {
    ctx.waitUntil(
      notifyTransactionOutcome(env, user, { success: false, reason, details }, appOrigin)
    );
    return Response.json({ error }, { status, headers });
  }

  let body: { amount?: unknown; category?: unknown; name?: unknown };
  try {
    const parsed = await readBody(request);
    if (parsed === undefined) return failed(413, "Request body is too large", "invalidBody", {});
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return failed(400, "Invalid JSON body", "invalidBody", {});
    }
    body = parsed;
  } catch {
    return failed(400, "Invalid JSON body", "invalidBody", {});
  }

  const category = typeof body.category === "string" ? body.category.trim() : null;
  const name = typeof body.name === "string" ? body.name.trim() : null;
  const rawAmount =
    typeof body.amount === "number" || typeof body.amount === "string"
      ? String(body.amount).trim()
      : "";
  const amount = Number(rawAmount);
  const validAmount =
    /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(rawAmount) &&
    Number.isFinite(amount) &&
    amount > 0 &&
    amount <= 1_000_000_000;
  const formattedAmount = validAmount ? displayAmount.format(amount) : rawAmount;
  const details = { amount: validAmount ? `$${formattedAmount}` : rawAmount, name, category };
  if (!validAmount) {
    return failed(400, "amount must be positive and at most 1000000000", "invalidAmount", details);
  }
  if (!category) {
    return failed(
      400,
      "category is required and must be a non-empty string",
      "missingCategory",
      details
    );
  }
  if ([...category].length > 50 || (name && [...name].length > 200)) {
    return failed(400, "category or name is too long", "invalidBody", {});
  }

  try {
    await createShortcutTransaction(env.DB, userId, String(amount), name, category);
  } catch {
    return failed(500, "Failed to create transaction", "saveError", details);
  }

  ctx.waitUntil(changed(userId));
  ctx.waitUntil(notifyTransactionOutcome(env, user, { success: true, details }, appOrigin));
  return Response.json({ success: true, amount: formattedAmount }, { status: 201, headers });
}

async function pushAction(
  db: D1Database,
  userId: string,
  action: string,
  params: Record<string, unknown>
) {
  if (action === "push.list") {
    const { results } = await db
      .prepare("SELECT endpoint FROM push_subscriptions WHERE user_id = ? ORDER BY endpoint")
      .bind(userId)
      .all<{ endpoint: string }>();
    return results.map(({ endpoint }) => endpoint);
  }

  const { endpoint, currentEndpoint, p256dh, auth_key, device_language } = params;
  if (typeof endpoint !== "string" || !endpoint || endpoint.length > 2048) {
    throw new Error("Invalid push endpoint");
  }
  if (action === "push.save") {
    if (
      !getPushProvider(endpoint) ||
      typeof p256dh !== "string" ||
      !/^[A-Za-z0-9_-]{87}$/.test(p256dh) ||
      typeof auth_key !== "string" ||
      !/^[A-Za-z0-9_-]{22}$/.test(auth_key) ||
      (device_language !== "en" && device_language !== "zh-HK")
    ) {
      throw new Error("Invalid push subscription");
    }

    const saved = await db
      .prepare(
        `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth_key, device_language)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (endpoint) DO UPDATE SET
           p256dh = excluded.p256dh,
           auth_key = excluded.auth_key,
           device_language = excluded.device_language
         WHERE push_subscriptions.user_id = excluded.user_id
         RETURNING endpoint`
      )
      .bind(endpoint, userId, p256dh, auth_key, device_language)
      .first<string>("endpoint");
    if (!saved) throw new Error("Push subscription belongs to another account");
    return null;
  }

  const remove = "DELETE FROM push_subscriptions WHERE user_id = ?1 AND endpoint = ?2";
  if (currentEndpoint === undefined) {
    const deleted = await db.prepare(remove).bind(userId, endpoint).run();
    return deleted.meta.changes > 0;
  }
  if (typeof currentEndpoint !== "string" || !currentEndpoint || currentEndpoint.length > 2048) {
    throw new Error("Invalid current push endpoint");
  }
  if (currentEndpoint === endpoint) return false;

  const [verified, deleted] = await db.batch([
    db
      .prepare("SELECT endpoint FROM push_subscriptions WHERE user_id = ? AND endpoint = ?")
      .bind(userId, currentEndpoint),
    db
      .prepare(
        `${remove} AND EXISTS (
         SELECT 1 FROM push_subscriptions WHERE user_id = ?1 AND endpoint = ?3
       )`
      )
      .bind(userId, endpoint, currentEndpoint),
  ]);
  if (verified.results.length === 0) return false;
  if (deleted.meta.changes === 0) throw new Error("Push subscription was not removed");
  return true;
}

export async function integrationAction(
  env: Env,
  userId: string,
  action: string,
  params: Record<string, unknown>
): Promise<unknown> {
  switch (action) {
    case "token.get":
      return getApiToken(env, userId);
    case "token.rotate":
      return rotateApiToken(env, userId);
    case "push.list":
    case "push.save":
    case "push.remove":
      return pushAction(env.DB, userId, action, params);
    default:
      throw new Error("Unknown integration action");
  }
}
