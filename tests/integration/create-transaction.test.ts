import { afterEach, expect, it, vi } from "vitest";

const { createClient, generateRequestDetails } = vi.hoisted(() => ({
  createClient: vi.fn(),
  generateRequestDetails: vi.fn(),
}));

vi.mock("npm:@supabase/supabase-js@2.120.0", () => ({ createClient }));
vi.mock("npm:web-push@3.6.7", () => ({ default: { generateRequestDetails } }));

const token = "A".repeat(43);
// JSON escapes each of these non-whitespace control characters into six bytes.
const escapedField = "\u0001".repeat(120);
const authorize = (lang = "en", requestCount = 1) => ({
  data: [{ user_id: "user-1", lang, request_count: requestCount, window_start: Date.now() }],
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each([
  { input: "5.50", saved: 5.5, display: "5.50" },
  { input: "20.800000000000001", saved: 20.8, display: "20.80" },
  { input: "7.0999999999999996", saved: 7.1, display: "7.10" },
  { input: 1000.005, saved: 1000.005, display: "1000.01" },
])(
  "returns $input as display text $display without rounding the saved amount",
  async ({ input, saved, display }) => {
    const serve = vi.fn<(handler: (request: Request) => Promise<Response>) => void>();
    vi.stubGlobal("Deno", { serve, env: { get: vi.fn() } });

    const rpc = vi.fn().mockResolvedValueOnce(authorize()).mockResolvedValueOnce({ error: null });
    createClient.mockReturnValue({ rpc });

    vi.resetModules();
    await import("../../supabase/functions/create-transaction/index");
    const handler = serve.mock.calls[0][0];
    const response = await handler(
      new Request("http://localhost/functions/v1/create-transaction", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ amount: input, category: "Coffee" }),
      })
    );

    expect(rpc).toHaveBeenCalledWith("create_shortcut_transaction", {
      p_user_id: "user-1",
      p_amount: saved,
      p_name: null,
      p_category: "Coffee",
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ success: true, amount: display });
  }
);

it.each([
  {
    payload: { amount: 5.5, name: "Coffee", category: "Restaurant" },
    language: "en",
    saveFails: false,
    status: 201,
    notification: { title: "Transaction saved", body: "Restaurant · $5.50 · Coffee" },
  },
  {
    payload: { amount: 123, category: "食飯" },
    provider: "google",
    language: "zh-HK",
    saveFails: false,
    status: 201,
    notification: { title: "記錄已儲存", body: "食飯 · $123.00" },
  },
  {
    payload: { amount: 5.5, name: "Coffee", category: "Restaurant" },
    language: "en",
    saveFails: true,
    status: 500,
    notification: {
      title: "Transaction failed",
      body: "Restaurant · $5.50 · Coffee\nCouldn't save the transaction.",
    },
  },
  {
    payload: { amount: "invalid", name: "Coffee", category: "Restaurant" },
    language: "system",
    saveFails: false,
    status: 400,
    notification: {
      title: "記錄失敗",
      body: "Restaurant · invalid · Coffee\n請輸入大於零的金額。",
    },
  },
  {
    payload: { amount: escapedField, name: escapedField, category: escapedField },
    language: "zh-HK",
    saveFails: false,
    status: 400,
    notification: { title: "記錄失敗", body: "請輸入大於零的金額。" },
  },
])("sends the transaction outcome after a $status response", async (testCase) => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const provider = testCase.provider ?? "apple";
  const endpoint =
    provider === "apple" ? "https://web.push.apple.com/token" : "https://fcm.googleapis.com/token";
  const serve = vi.fn<(handler: (request: Request) => Promise<Response>) => void>();
  vi.stubGlobal("Deno", { serve, env: { get: vi.fn(() => "configured") } });
  const waitUntil = vi.fn<(task: Promise<void>) => void>();
  vi.stubGlobal("EdgeRuntime", { waitUntil });
  const pushFetch = vi.fn().mockResolvedValue(new Response(null, { status: 410 }));
  vi.stubGlobal("fetch", pushFetch);
  generateRequestDetails.mockReturnValue({ headers: {}, body: new Uint8Array([1]) });

  const selectSubscriptions = vi.fn().mockResolvedValue({
    data: [
      { endpoint, p256dh: "key", auth_key: "auth", device_language: "zh-HK" },
      { endpoint: "https://example.com/not-a-push-endpoint" },
    ],
  });
  const staleSubscription = {
    eq: vi.fn().mockReturnThis(),
    then: (resolve: (result: { error: null }) => void) => resolve({ error: null }),
  };
  const rpc = vi
    .fn()
    .mockResolvedValueOnce(authorize(testCase.language))
    .mockResolvedValueOnce({ error: testCase.saveFails ? new Error("database error") : null });
  createClient.mockReturnValue({
    from: (table: string) => {
      if (table === "push_subscriptions") {
        return { select: () => ({ eq: selectSubscriptions }), delete: () => staleSubscription };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc,
  });

  vi.resetModules();
  await import("../../supabase/functions/create-transaction/index");
  const response = await serve.mock.calls[0][0](
    new Request("http://localhost/functions/v1/create-transaction", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(testCase.payload),
    })
  );

  expect(response.status).toBe(testCase.status);
  if (testCase.status === 400) expect(rpc).toHaveBeenCalledTimes(1);
  expect(waitUntil).toHaveBeenCalledTimes(1);
  await waitUntil.mock.calls[0][0];
  expect(selectSubscriptions).toHaveBeenCalledWith("user_id", "user-1");
  const plaintext: string = generateRequestDetails.mock.calls[0][1];
  expect(JSON.parse(plaintext)).toEqual(
    provider === "apple"
      ? {
          ...testCase.notification,
          web_push: 8030,
          notification: {
            ...testCase.notification,
            navigate: "https://spendy2.vercel.app/transactions",
          },
        }
      : testCase.notification
  );
  expect(Buffer.byteLength(plaintext) + 103).toBeLessThanOrEqual(4096);
  expect(warn).toHaveBeenCalledWith(
    `Transaction push subscription expired at ${provider} (HTTP 410)`
  );
  expect(generateRequestDetails).toHaveBeenCalledExactlyOnceWith(
    { endpoint, keys: { p256dh: "key", auth: "auth" } },
    plaintext,
    expect.objectContaining({ TTL: 300, urgency: "high" })
  );
  expect(pushFetch).toHaveBeenCalledExactlyOnceWith(
    endpoint,
    expect.objectContaining({ method: "POST", redirect: "error" })
  );
  expect(staleSubscription.eq.mock.calls).toEqual([
    ["user_id", "user-1"],
    ["endpoint", endpoint],
    ["p256dh", "key"],
  ]);
});

it.each([
  { auth: authorize("en", 61), body: "{}", status: 429 },
  { auth: { error: new Error("database unavailable") }, body: "{}", status: 503 },
  { auth: { data: [] }, body: "{}", status: 401 },
  {
    auth: authorize(),
    body: JSON.stringify({ amount: 1, category: "x".repeat(5000) }),
    status: 413,
  },
  {
    auth: authorize(),
    body: JSON.stringify({ amount: 1_000_000_001, category: "Coffee" }),
    status: 400,
  },
  { auth: authorize(), body: JSON.stringify({ amount: 1, category: "x".repeat(51) }), status: 400 },
])("does not save rejected requests ($status)", async ({ auth, body, status }) => {
  const serve = vi.fn<(handler: (request: Request) => Promise<Response>) => void>();
  vi.stubGlobal("Deno", { serve, env: { get: vi.fn() } });
  const rpc = vi.fn().mockResolvedValue(auth);
  createClient.mockReturnValue({ rpc });
  vi.resetModules();
  await import("../../supabase/functions/create-transaction/index");
  const response = await serve.mock.calls[0][0](
    new Request("http://localhost/functions/v1/create-transaction", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body,
    })
  );
  expect(response.status).toBe(status);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("authorize_shortcut_request", { p_token: token });
  if (status === 429) expect(response.headers.get("Retry-After")).toBeTruthy();
});

it("rejects the retired push test route before processing a payment", async () => {
  const serve = vi.fn<(handler: (request: Request) => Promise<Response>) => void>();
  vi.stubGlobal("Deno", { serve, env: { get: vi.fn() } });
  vi.resetModules();
  await import("../../supabase/functions/create-transaction/index");
  const handler = serve.mock.calls[0][0];

  for (const suffix of ["push-test", "push-test/"]) {
    const response = await handler(
      new Request(`http://localhost/functions/v1/create-transaction/${suffix}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ amount: 1, category: "Coffee" }),
      })
    );
    expect(response.status).toBe(404);
  }
  expect(createClient).not.toHaveBeenCalled();
  expect(generateRequestDetails).not.toHaveBeenCalled();
});
