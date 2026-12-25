import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createTestHarness } from "wrangler";

const server = createTestHarness({
  workers: [
    {
      configPath: "wrangler.jsonc",
      secrets: {
        APP_ORIGIN: "",
        GOOGLE_CLIENT_ID: "test",
        GOOGLE_CLIENT_SECRET: "test",
        OWNER_EMAIL: "me@example.test",
        TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        WEB_PUSH_PRIVATE_KEY: "",
        WEB_PUSH_PUBLIC_KEY: "",
        WEB_PUSH_SUBJECT: "",
      },
    },
  ],
});
try {
  const { url } = await server.listen();
  const worker = server.getWorker();
  await worker.applyD1Migrations("DB");
  const { DB } = await worker.getEnv();
  const secret = randomBytes(32).toString("hex");
  const digest = createHash("sha256").update(secret).digest("base64url");
  await DB.batch([
    DB.prepare("INSERT INTO allowed_emails VALUES('me@example.test')"),
    DB.prepare(
      "INSERT INTO users(id,google_sub,email,name,created_at) VALUES('me','sub','me@example.test','Me',1)"
    ),
    DB.prepare("INSERT INTO sessions VALUES(?, 'me', ?)").bind(digest, Date.now() + 180000),
  ]);
  const headers = {
    origin: url.origin,
    cookie: "spendy-session=" + secret,
    "X-Spendy-User": "me",
    "Content-Type": "application/json",
  };
  const send = (action, params = {}, overrides = {}) =>
    server.fetch("/api/action", {
      method: "POST",
      headers: { ...headers, ...overrides },
      body: JSON.stringify({ action, params }),
    });
  async function run(action, params) {
    const response = await send(action, params);
    const result = await response.json();
    assert.equal(response.status, 200, action + " " + JSON.stringify(result));
    return result.data;
  }
  assert.equal((await send("token.get", {}, { origin: "https://other.test" })).status, 403);
  assert.equal((await send("token.get", {}, { cookie: "" })).status, 401);
  assert.equal((await send("token.get", {}, { "X-Spendy-User": "other" })).status, 401);
  assert.equal((await (await server.fetch("/api/auth/me", { headers })).json()).user.id, "me");
  const socket = (
    await server.fetch("/api/events", { headers: { ...headers, Upgrade: "websocket" } })
  ).webSocket;
  assert.ok(socket);
  const revisions = [];
  socket.addEventListener("message", (event) => revisions.push(JSON.parse(event.data).revision));
  socket.accept();
  await run("language.set", { lang: "zh-HK" });
  assert.equal(await run("language.get"), "zh-HK");
  const tx = await run("transactions.createTransaction", {
    type: "income",
    amount: 12.34,
    createdAt: Date.now(),
    name: "Income",
    timezoneOffset: 480,
  });
  assert.equal((await run("transactions.getTransactionById", { id: tx })).amount, 12.34);
  const token = await run("token.get");
  const create = await server.fetch("/functions/v1/create-transaction", {
    method: "POST",
    headers: { authorization: "Bearer " + token },
    body: JSON.stringify({ amount: 3.125, category: "New" }),
  });
  assert.equal(create.status, 201, await create.text());
  assert.equal((await run("transactions.listTransactionsPaginated")).data.length, 2);
  assert.equal(
    (await run("aggregates.getChartOverview", { filters: { ratio: { kind: "all" } } })).annual
      .length,
    2
  );
  await run("transactions.deleteTransaction", { id: tx });
  assert.ok(revisions.length >= 2 && Math.max(...revisions) > 0, "Expected WebSocket updates");
  socket.close();
  for (const name of ["api", "octopus"]) {
    const shortcut = await server.fetch(`/shortcuts/spendy-${name}.shortcut`);
    assert.equal(shortcut.status, 200);
    assert.equal(shortcut.headers.get("content-type"), "application/x-apple-shortcut");
  }
  assert.equal((await server.fetch("/shortcuts/spendy-messages.shortcut")).status, 404);
  for (const path of ["/api/missing", "/functions/missing", "/shortcuts/missing.shortcut"]) {
    assert.equal(
      (await server.fetch(path, { headers: { "Sec-Fetch-Mode": "navigate", Accept: "text/html" } }))
        .status,
      404
    );
  }
  const deepLink = await server.fetch("/charts", {
    headers: { "Sec-Fetch-Mode": "navigate", Accept: "text/html" },
  });
  assert.ok((await deepLink.text()).includes('id="root"'));
  assert.ok(deepLink.headers.has("Content-Security-Policy"));
  if (process.argv.includes("--browser"))
    await (await import("./browser-smoke.mjs")).browserSmoke({ url, secret, run });
  await DB.prepare("DELETE FROM allowed_emails").run();
  assert.equal((await send("language.get")).status, 403);
  process.stdout.write("Worker, D1, WebSockets, API, authorization, and assets passed.\n");
} finally {
  await server.close();
}
