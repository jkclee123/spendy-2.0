import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import {
  getPushPublicKey,
  notifyTransactionOutcome,
  type FailureReason,
  type SubmittedDetails,
} from "./push.ts";

const RATE_LIMIT = 60; // requests per minute
const RATE_WINDOW_MS = 60_000;
const MAX_BODY_BYTES = 4096;
const displayAmount = new Intl.NumberFormat("en-US", {
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

interface RequestBody {
  amount?: unknown;
  category?: unknown;
  name?: unknown;
}

async function readBody(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new Error("Missing body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "";
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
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

function createServiceClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
  );
}

Deno.serve(async (req: Request) => {
  const path = new URL(req.url).pathname;
  if (/\/create-transaction\/push-test\/?$/.test(path)) {
    // Never process an old diagnostic request as a payment.
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  if (req.method === "GET" && path.endsWith("/create-transaction/push-config")) {
    const publicKey = getPushPublicKey();
    return Response.json(publicKey ? { publicKey } : { error: "Web Push is unavailable" }, {
      status: publicKey ? 200 : 503,
      headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
    });
  }

  // Only allow POST
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Extract Bearer token
  const authHeader = req.headers.get("Authorization");
  const apiToken = authHeader?.match(/^Bearer ([A-Za-z0-9+/_-]{43}=?)$/i)?.[1];
  if (!apiToken) {
    return new Response(JSON.stringify({ error: "Invalid or missing API token" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  // Create service-role Supabase client
  const supabase = createServiceClient();

  const { data: authorization, error: authError } = await supabase.rpc(
    "authorize_shortcut_request",
    { p_token: apiToken }
  );
  if (authError) {
    return Response.json({ error: "Transaction service unavailable" }, { status: 503 });
  }
  const authorized = authorization?.[0];
  if (!authorized) {
    return new Response(JSON.stringify({ error: "Invalid or missing API token" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const {
    user_id: userId,
    lang,
    request_count: requestCount,
    window_start: windowStartTs,
  } = authorized;
  const user = { id: userId, lang };
  const resetAt = windowStartTs + RATE_WINDOW_MS;
  const remaining = Math.max(0, RATE_LIMIT - requestCount);

  const rateLimitHeaders = {
    "Content-Type": "application/json",
    "X-RateLimit-Limit": String(RATE_LIMIT),
    "X-RateLimit-Remaining": String(remaining),
    "X-RateLimit-Reset": String(resetAt),
  };

  if (requestCount > RATE_LIMIT) {
    return new Response(JSON.stringify({ error: "Rate limit exceeded. Try again later." }), {
      status: 429,
      headers: {
        ...rateLimitHeaders,
        "Retry-After": String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))),
      },
    });
  }

  function failed(status: number, error: string, reason: FailureReason, details: SubmittedDetails) {
    notifyTransactionOutcome(supabase, user, { success: false, reason, details });
    return Response.json({ error }, { status, headers: rateLimitHeaders });
  }

  // Parse request body
  let body: RequestBody;
  try {
    const parsed = await readBody(req);
    if (parsed === undefined) {
      return failed(413, "Request body is too large", "invalidBody", {});
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return failed(400, "Invalid JSON body", "invalidBody", {});
    }
    body = parsed;
  } catch {
    return failed(400, "Invalid JSON body", "invalidBody", {});
  }

  const categoryName = typeof body.category === "string" ? body.category.trim() : null;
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
  const details = {
    amount: validAmount ? `$${formattedAmount}` : rawAmount,
    name,
    category: categoryName,
  };
  if (!validAmount) {
    return failed(400, "amount must be positive and at most 1000000000", "invalidAmount", details);
  }
  if (!categoryName) {
    return failed(
      400,
      "category is required and must be a non-empty string",
      "missingCategory",
      details
    );
  }
  if ([...categoryName].length > 50 || (name && [...name].length > 200)) {
    return failed(400, "category or name is too long", "invalidBody", {});
  }

  try {
    const { error: txError } = await supabase.rpc("create_shortcut_transaction", {
      p_user_id: userId,
      p_amount: amount,
      p_name: name,
      p_category: categoryName,
    });
    if (txError) return failed(500, "Failed to create transaction", "saveError", details);
  } catch {
    return failed(500, "Failed to create transaction", "saveError", details);
  }

  notifyTransactionOutcome(supabase, user, { success: true, details });
  return Response.json(
    { success: true, amount: formattedAmount },
    {
      status: 201,
      headers: rateLimitHeaders,
    }
  );
});
