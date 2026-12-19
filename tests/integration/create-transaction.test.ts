import { createHash } from "node:crypto";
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
  const { notificationId } = JSON.parse(plaintext);
  expect(notificationId).toMatch(/^[a-f0-9-]{36}$/);
  const legacyPayload = { ...testCase.notification, notificationId };
  expect(JSON.parse(plaintext)).toEqual(
    provider === "apple"
      ? {
          ...legacyPayload,
          web_push: 8030,
          mutable: true,
          notification: {
            ...testCase.notification,
            navigate: "https://spendy2.vercel.app/transactions",
            data: { notificationId },
          },
        }
      : legacyPayload
  );
  expect(Buffer.byteLength(plaintext) + 103).toBeLessThanOrEqual(4096);
  expect(warn).toHaveBeenCalledWith(
    `Transaction push subscription expired at ${provider} (HTTP 410)`,
    notificationId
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

const trialSecret = "a1".repeat(32);
const trialId = "7712258e-69b5-418d-8a04-846afda975fd";
const trialUserId = "23ba8711-88bd-43b0-8419-5bfa404700ea";
const appleEndpoint = "https://web.push.apple.com/trial-device";
const trialUrl = "http://localhost/functions/v1/create-transaction/push-test";

async function setupTrialHandler() {
  const serve = vi.fn<(handler: (request: Request) => Promise<Response>) => void>();
  vi.stubGlobal("Deno", { serve, env: { get: vi.fn(() => "configured") } });
  vi.resetModules();
  await import("../../supabase/functions/create-transaction/index");
  return serve.mock.calls[0][0];
}

function trialRequest(method = "POST", secret: string | null = trialSecret, url = trialUrl) {
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (secret !== null) headers.set("X-Spendy-Trial", secret);
  return new Request(url, { method, headers });
}

function mockTrialDatabase() {
  const maybeSingle = vi.fn();
  const claim = {
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle,
  };
  const lookup = { select: vi.fn().mockReturnThis(), eq: vi.fn() };
  const rpc = vi.fn();
  const from = vi.fn((table: string) => {
    if (table === "push_delivery_trials") return claim;
    if (table === "push_subscriptions") return lookup;
    throw new Error("Unexpected table");
  });
  createClient.mockReturnValue({ from, rpc });
  return { claim, lookup, from, rpc };
}

it.each(["GET", "HEAD", "OPTIONS", "PUT", "DELETE"])(
  "handles %s on the trial route without reaching payment auth",
  async (method) => {
    const handler = await setupTrialHandler();
    expect((await handler(trialRequest(method))).status).toBe(405);
    expect(createClient).not.toHaveBeenCalled();
  }
);

it.each([null, trialSecret.toUpperCase(), trialSecret.slice(1), `${trialSecret}, ${trialSecret}`])(
  "requires exactly one lowercase hexadecimal trial secret (%s)",
  async (secret) => {
    const handler = await setupTrialHandler();
    expect((await handler(trialRequest("POST", secret, `${trialUrl}/`))).status).toBe(401);
    expect(createClient).not.toHaveBeenCalled();
  }
);

it.each(["A", "B", "C"])(
  "uses an atomic claim and sends at most one mode %s diagnostic to the matched device",
  async (mode) => {
    const hash = (value: string) => createHash("sha256").update(value).digest("hex");
    const handler = await setupTrialHandler();
    const { claim, lookup, from, rpc } = mockTrialDatabase();
    const label = `${mode}1`;
    const trial = {
      id: trialId,
      user_id: trialUserId,
      endpoint_hash: hash(appleEndpoint),
      mode,
      label,
    };
    claim.maybeSingle
      .mockResolvedValueOnce({ data: trial, error: null })
      .mockResolvedValueOnce({ data: null, error: null });
    lookup.eq.mockResolvedValue({
      data: [
        { endpoint: `${appleEndpoint}?other`, p256dh: "other", auth_key: "other" },
        { endpoint: appleEndpoint, p256dh: "key", auth_key: "auth" },
        { endpoint: appleEndpoint, p256dh: "duplicate", auth_key: "duplicate" },
      ],
      error: null,
    });
    generateRequestDetails.mockReturnValue({ headers: {}, body: new Uint8Array([1]) });
    const apnsId = mode === "C" ? "untrusted header" : crypto.randomUUID();
    const fetchPush = vi
      .fn()
      .mockResolvedValue(new Response(null, { headers: { "apns-id": apnsId } }));
    vi.stubGlobal("fetch", fetchPush);
    const log = vi.spyOn(console, "info").mockImplementation(() => {});

    const results = await Promise.all([handler(trialRequest()), handler(trialRequest())]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 401]);
    const result = await results.find(({ ok }) => ok)!.json();
    expect(result).toEqual({
      trialId,
      label,
      sentAt: expect.any(String),
      httpStatus: 200,
      ...(mode === "C" ? {} : { apnsId }),
    });
    expect(log).toHaveBeenCalledExactlyOnceWith("Diagnostic push response", result);
    expect(rpc).not.toHaveBeenCalled();
    expect(from.mock.calls.filter(([table]) => table === "push_subscriptions")).toHaveLength(1);
    expect(lookup.select).toHaveBeenCalledExactlyOnceWith("endpoint, p256dh, auth_key");
    expect(lookup.eq).toHaveBeenCalledExactlyOnceWith("user_id", trialUserId);
    expect(claim.eq.mock.calls).toEqual([
      ["token_hash", hash(trialSecret)],
      ["token_hash", hash(trialSecret)],
    ]);
    expect(claim.is.mock.calls).toEqual([
      ["claimed_at", null],
      ["claimed_at", null],
    ]);
    for (const [index, [{ claimed_at: now }]] of claim.update.mock.calls.entries()) {
      expect(claim.lte.mock.calls[index]).toEqual(["scheduled_at", now]);
      expect(claim.gt.mock.calls[index]).toEqual(["expires_at", now]);
      expect(claim.select.mock.calls[index]).toEqual(["id, user_id, endpoint_hash, mode, label"]);
    }
    expect(fetchPush).toHaveBeenCalledExactlyOnceWith(
      appleEndpoint,
      expect.objectContaining({
        method: "POST",
        redirect: "error",
      })
    );
    expect(generateRequestDetails).toHaveBeenCalledExactlyOnceWith(
      { endpoint: appleEndpoint, keys: { p256dh: "key", auth: "auth" } },
      expect.any(String),
      expect.objectContaining({ TTL: 300, urgency: "high" })
    );
    const payload = JSON.parse(generateRequestDetails.mock.calls[0][1]);
    const localTime = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Hong_Kong",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(result.sentAt));
    const title = `Spendy test ${label}`;
    const body = `${localTime} HKT · No payment created`;
    const marker = mode === "B" ? { skipNotificationHistory: true } : {};
    expect(payload).toEqual({
      title,
      body,
      notificationId: trialId,
      web_push: 8030,
      ...marker,
      ...(mode === "C" ? {} : { mutable: true }),
      notification: {
        title,
        body,
        navigate: "https://spendy2.vercel.app/transactions",
        ...(mode === "C" ? {} : { data: { notificationId: trialId, ...marker } }),
      },
    });
  }
);

it("fails closed when the trial table is unavailable", async () => {
  const handler = await setupTrialHandler();
  const { claim, from, rpc } = mockTrialDatabase();
  claim.maybeSingle.mockResolvedValue({ data: null, error: { message: trialSecret } });
  const response = await handler(trialRequest());
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Push trial unavailable" });
  expect(from).toHaveBeenCalledExactlyOnceWith("push_delivery_trials");
  expect(rpc).not.toHaveBeenCalled();
  expect(generateRequestDetails).not.toHaveBeenCalled();
});

it("cannot send a trial to a matched endpoint outside the Apple allowlist", async () => {
  const handler = await setupTrialHandler();
  const { claim, lookup, rpc } = mockTrialDatabase();
  const endpoint = "https://web.push.apple.com.example.com/trial-device";
  claim.maybeSingle.mockResolvedValue({
    data: {
      id: trialId,
      user_id: trialUserId,
      endpoint_hash: createHash("sha256").update(endpoint).digest("hex"),
      mode: "A",
      label: "A1",
    },
    error: null,
  });
  lookup.eq.mockResolvedValue({ data: [{ endpoint }], error: null });
  const response = await handler(trialRequest());
  expect(response.status).toBe(404);
  expect(generateRequestDetails).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
