import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  getPushPublicKey,
  notifyTransactionOutcome,
  type FailureReason,
  type SubmittedDetails,
} from "./push.ts";

const RATE_LIMIT = 60; // requests per minute
const RATE_WINDOW_MS = 60_000;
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

Deno.serve(async (req: Request) => {
  if (
    req.method === "GET" &&
    new URL(req.url).pathname.endsWith("/create-transaction/push-config")
  ) {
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
  if (!authHeader?.startsWith("Bearer ")) {
    return new Response(JSON.stringify({ error: "Invalid or missing API token" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const apiToken = authHeader.slice(7).trim();

  // Create service-role Supabase client
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
  );

  // Look up user by API token
  const { data: userRow, error: userError } = await supabase
    .from("users")
    .select("id, lang")
    .eq("api_token", apiToken)
    .single();

  if (userError || !userRow) {
    return new Response(JSON.stringify({ error: "Invalid or missing API token" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { id: userId, lang } = userRow;
  const user = { id: userId, lang };
  const now = Date.now();
  const windowStart = now - RATE_WINDOW_MS;

  // Rate limit check: count requests in current window
  const { data: rateData } = await supabase
    .from("rate_limits")
    .select("id, request_count, window_start")
    .eq("api_token", apiToken)
    .single();

  let requestCount = 1;
  let windowStartTs = now;

  if (rateData) {
    if (rateData.window_start >= windowStart) {
      // Within current window
      requestCount = rateData.request_count + 1;
      windowStartTs = rateData.window_start;
    }
    // Update rate limit record
    await supabase
      .from("rate_limits")
      .update({ request_count: requestCount, window_start: windowStartTs })
      .eq("id", rateData.id);
  } else {
    // Create new rate limit record
    await supabase
      .from("rate_limits")
      .insert({ api_token: apiToken, request_count: 1, window_start: now });
  }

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
      headers: rateLimitHeaders,
    });
  }

  function failed(status: number, error: string, reason: FailureReason, details: SubmittedDetails) {
    notifyTransactionOutcome(supabase, user, { success: false, reason, details });
    return Response.json({ error }, { status, headers: rateLimitHeaders });
  }

  // Parse request body
  let body: RequestBody;
  try {
    body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return failed(400, "Invalid JSON body", "invalidBody", {});
    }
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
  const validAmount = Number.isFinite(amount) && amount > 0;
  const formattedAmount = validAmount ? displayAmount.format(amount) : rawAmount;
  const details = {
    amount: validAmount ? `$${formattedAmount}` : rawAmount,
    name,
    category: categoryName,
  };
  if (!validAmount) {
    return failed(400, "amount must be a positive number", "invalidAmount", details);
  }
  if (!categoryName) {
    return failed(
      400,
      "category is required and must be a non-empty string",
      "missingCategory",
      details
    );
  }

  try {
    const { data: foundCategoryId } = await supabase.rpc("find_category_by_name", {
      p_user_id: userId,
      p_name: categoryName,
    });

    let categoryId = foundCategoryId as string | null;
    if (!categoryId) {
      const { data: newCategory } = await supabase
        .from("user_categories")
        .insert({
          user_id: userId,
          emoji: "❓",
          en_name: categoryName,
          zh_name: categoryName,
          created_at: Date.now(),
        })
        .select("id")
        .single();
      categoryId = newCategory?.id ?? null;
    }

    const { error: txError } = await supabase.rpc("create_transaction_from_web", {
      p_user_id: userId,
      p_amount: amount,
      p_name: name,
      p_category_id: categoryId,
      p_type: "expense",
      p_created_at: Date.now(),
      p_timezone_offset: 0,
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
