import { afterEach, expect, it, vi } from "vitest";
import webPush from "web-push";

import type { Env } from "../../worker/env";
import { integrationAction, shortcut } from "../../worker/integrations";
import { importApiToken } from "../../worker/tokens";
import { testDb } from "../d1";

const baseUrl = "https://spendy.example.com/functions/v1/create-transaction";
const token = "A".repeat(43);
const userId = "user-1";
const escapedField = "\u0001".repeat(120);

async function fixture(lang = "en") {
  const DB = await testDb();
  await DB.prepare(
    `INSERT INTO users (id, google_sub, email, name, created_at, lang)
     VALUES ('user-1', 'sub-1', 'user@example.com', 'User', 0, ?)`
  )
    .bind(lang)
    .run();
  await DB.exec("INSERT INTO allowed_emails VALUES ('user@example.com')");
  const env = { DB, TOKEN_ENCRYPTION_KEY: btoa("k".repeat(32)) } as Env;
  await importApiToken(env, userId, token);
  const jobs: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(job: Promise<unknown>) {
      jobs.push(job);
    },
  };
  const changed = vi.fn(async (_userId: string) => {});
  const send = (body: string, authorization = token, url = baseUrl) =>
    shortcut(
      new Request(url, {
        method: "POST",
        body,
        headers: { Authorization: `Bearer ${authorization}` },
      }),
      env,
      ctx,
      changed
    );
  const transactions = () =>
    DB.prepare("SELECT amount, name, category_id, user_id FROM transactions").all();
  return { env, send, jobs, changed, transactions };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  { input: "5.50", saved: "5.5", display: "5.50" },
  { input: "20.800000000000001", saved: "20.8", display: "20.80" },
  { input: "7.0999999999999996", saved: "7.1", display: "7.10" },
  { input: 1000.005, saved: "1000.005", display: "1000.01" },
])("returns $input as $display while saving $saved", async ({ input, saved, display }) => {
  const { env, send, transactions, changed, jobs } = await fixture();
  const response = await send(
    JSON.stringify({ amount: input, name: " Latte ", category: " Coffee " })
  );
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ success: true, amount: display });
  expect(response.headers.get("X-RateLimit-Remaining")).toBe("59");
  const category = await env.DB.prepare(
    "SELECT id FROM user_categories WHERE en_name = 'Coffee'"
  ).first<string>("id");
  expect(category).toBeTruthy();
  expect((await transactions()).results).toEqual([
    { amount: saved, name: "Latte", category_id: category, user_id: userId },
  ]);
  await Promise.all(jobs);
  expect(changed).toHaveBeenCalledExactlyOnceWith(userId);
});

it.each([
  { payload: "", status: 400 },
  { payload: "{", status: 400 },
  { payload: "[]", status: 400 },
  { payload: JSON.stringify({ amount: 1, category: "é".repeat(2500) }), status: 413 },
  { payload: JSON.stringify({ amount: 1_000_000_001, category: "Coffee" }), status: 400 },
  { payload: JSON.stringify({ amount: "0x20", category: "Coffee" }), status: 400 },
  { payload: JSON.stringify({ amount: 1, category: "😀".repeat(51) }), status: 400 },
  {
    payload: JSON.stringify({ amount: 1, category: "Coffee", name: "x".repeat(201) }),
    status: 400,
  },
  { payload: JSON.stringify({ amount: 1, category: " " }), status: 400 },
])("returns $status without saving a rejected request", async ({ payload, status }) => {
  const { send, transactions, changed, jobs } = await fixture();
  expect((await send(payload)).status).toBe(status);
  expect((await transactions()).results).toEqual([]);
  await Promise.all(jobs);
  expect(changed).not.toHaveBeenCalled();
});

it("shares rate limits across token rotation, caps the counter, and resets the expired window", async () => {
  const { env, send, jobs } = await fixture();
  const responses = await Promise.all(Array.from({ length: 60 }, () => send("{}")));
  expect(responses.every(({ status }) => status === 400)).toBe(true);
  expect(new Set(responses.map(({ headers }) => headers.get("X-RateLimit-Remaining"))).size).toBe(
    60
  );

  const rotated = String(await integrationAction(env, userId, "token.rotate", {}));
  expect((await send("{}")).status).toBe(401);
  const limited = await send("{}", rotated);
  expect(limited.status).toBe(429);
  expect(limited.headers.get("Retry-After")).toMatch(/^\d+$/);
  expect((await send("{}", rotated)).status).toBe(429);
  expect(
    await env.DB.prepare("SELECT request_count FROM shortcut_rate_limits").first("request_count")
  ).toBe(61);

  await env.DB.exec("UPDATE shortcut_rate_limits SET window_start = 0");
  const reset = await send("{}", rotated);
  expect(reset.status).toBe(400);
  expect(reset.headers.get("X-RateLimit-Remaining")).toBe("59");

  await env.DB.exec("DELETE FROM allowed_emails");
  expect((await send("{}", rotated)).status).toBe(401);
  await Promise.all(jobs);
});

it("allows an existing category at the category cap and rejects a new category", async () => {
  const { env, send, transactions, jobs } = await fixture();
  await env.DB.exec(`
    WITH RECURSIVE category_number (n) AS (
      SELECT 1 UNION ALL SELECT n + 1 FROM category_number WHERE n < 250
    )
    INSERT INTO user_categories (id, user_id, emoji, en_name, created_at)
    SELECT 'category-' || n, 'user-1', '?', 'Category ' || n, 0 FROM category_number
  `);
  expect((await send('{"amount":1,"category":"New"}')).status).toBe(500);
  expect((await send('{"amount":1,"category":"Category 250"}')).status).toBe(201);
  expect((await transactions()).results).toHaveLength(1);
  await Promise.all(jobs);
});

it("rejects the retired push test route and unexpected routes before authorizing a payment", async () => {
  const { env, send, transactions, jobs } = await fixture();
  for (const suffix of ["push-test", "push-test/", "unknown", "push-config"]) {
    expect(
      (await send('{"amount":1,"category":"Coffee"}', token, `${baseUrl}/${suffix}`)).status
    ).toBe(404);
  }
  expect((await transactions()).results).toEqual([]);
  expect(await env.DB.prepare("SELECT user_id FROM shortcut_rate_limits").first()).toBeNull();
  expect(jobs).toHaveLength(0);
});

it("returns 503 when the token store is unavailable", async () => {
  const { env, send, transactions, jobs } = await fixture();
  await env.DB.exec("DROP TABLE api_tokens");
  expect((await send("{}")).status).toBe(503);
  expect((await transactions()).results).toEqual([]);
  expect(jobs).toHaveLength(0);
});

it.each([
  {
    provider: "apple",
    language: "en",
    payload: { amount: 5.5, name: "Coffee", category: "Restaurant" },
    status: 201,
    notification: { title: "Transaction saved", body: "Restaurant · $5.50 · Coffee" },
    redirect: true,
  },
  {
    provider: "apple",
    language: "system",
    payload: { amount: "invalid", name: "Coffee", category: "Restaurant" },
    status: 400,
    notification: {
      title: "記錄失敗",
      body: "Restaurant · invalid · Coffee\n請輸入大於零的金額。",
    },
  },
  {
    provider: "google",
    language: "en",
    payload: { amount: 5.5, name: "Coffee", category: "Restaurant" },
    status: 201,
    notification: { title: "Transaction saved", body: "Restaurant · $5.50 · Coffee" },
  },
  {
    provider: "google",
    language: "en",
    payload: { amount: 5.5, name: "Coffee", category: "Restaurant" },
    status: 500,
    notification: {
      title: "Transaction failed",
      body: "Restaurant · $5.50 · Coffee\nCouldn't save the transaction.",
    },
  },
  {
    provider: "apple",
    language: "zh-HK",
    payload: { amount: escapedField, name: escapedField, category: escapedField },
    status: 400,
    notification: { title: "記錄失敗", body: "請輸入大於零的金額。" },
  },
])("sends $status to $provider and prunes only expired endpoints", async (testCase) => {
  const { env, send, jobs } = await fixture(testCase.language);
  if (testCase.status === 500) {
    await env.DB.exec(`
      CREATE TRIGGER reject_transaction BEFORE INSERT ON transactions
      BEGIN SELECT RAISE(ABORT, 'Simulated database error'); END
    `);
  }
  Object.assign(env, {
    WEB_PUSH_PUBLIC_KEY: "public",
    WEB_PUSH_PRIVATE_KEY: "private",
    WEB_PUSH_SUBJECT: "mailto:owner@example.com",
  });
  const endpoint =
    testCase.provider === "apple"
      ? "https://web.push.apple.com/token"
      : "https://fcm.googleapis.com/token";
  const p256dh = "A".repeat(87);
  const auth = "A".repeat(22);
  await integrationAction(env, userId, "push.save", {
    endpoint,
    p256dh,
    auth_key: auth,
    device_language: "zh-HK",
  });

  const generate = vi.spyOn(webPush, "generateRequestDetails").mockReturnValue({
    endpoint,
    method: "POST",
    headers: { TTL: "300" },
    body: Buffer.from([1]),
  });
  const providerResponse = testCase.redirect
    ? Response.redirect("https://other.example.com/", 307)
    : new Response(null, { status: 410 });
  const fetchPush = vi.fn().mockResolvedValue(providerResponse);
  vi.stubGlobal("fetch", fetchPush);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

  expect((await send(JSON.stringify(testCase.payload))).status).toBe(testCase.status);
  await Promise.all(jobs);
  const plaintext = generate.mock.calls[0]?.[1] as string;
  expect(JSON.parse(plaintext)).toEqual(
    testCase.provider === "apple"
      ? {
          ...testCase.notification,
          web_push: 8030,
          notification: {
            ...testCase.notification,
            navigate: "https://spendy.example.com/transactions",
          },
        }
      : testCase.notification
  );
  expect(Buffer.byteLength(plaintext) + 103).toBeLessThanOrEqual(4096);
  expect(generate).toHaveBeenCalledExactlyOnceWith(
    { endpoint, keys: { p256dh, auth } },
    plaintext,
    expect.objectContaining({ TTL: 300, urgency: "high" })
  );
  expect(fetchPush).toHaveBeenCalledExactlyOnceWith(
    endpoint,
    expect.objectContaining({ method: "POST", redirect: "manual" })
  );
  if (testCase.redirect) {
    expect(warn).toHaveBeenCalledWith("Transaction push rejected by apple (HTTP 307)");
  }
  expect(await integrationAction(env, userId, "push.status", { endpoint })).toBe(
    !!testCase.redirect
  );
});
