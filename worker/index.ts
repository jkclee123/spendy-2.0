import { Hono } from "hono";
import { auth, session } from "./auth";
import { changed, subscribe } from "./events";
import { dataAction } from "./data";
import { integrationAction, shortcut } from "./integrations";
import type { Env } from "./env";
export { UserEvents } from "./events";

const app = new Hono<{ Bindings: Env }>();
const mutations = new Set([
  "transactions.createTransaction",
  "transactions.updateTransaction",
  "transactions.deleteTransaction",
  "categories.createCategory",
  "categories.updateCategory",
  "categories.deactivateCategory",
  "categories.activateCategory",
  "language.set",
]);
const error = (status: number, message: string) => Response.json({ error: message }, { status });
app.use("*", async (c, next) => {
  const request = c.req.raw;
  const origin = new URL(request.url).origin;
  if (c.env.APP_ORIGIN && origin !== c.env.APP_ORIGIN) return error(403, "Invalid host");
  if (
    c.req.path.startsWith("/api/") &&
    (request.method !== "GET" || c.req.path === "/api/events") &&
    request.headers.get("Origin") !== origin
  )
    return error(403, "Invalid origin");
  await next();
  if (c.res.status !== 101) {
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "DENY");
  }
});
app.get("/shortcuts/*", async (c) => {
  if (!/^\/shortcuts\/spendy-(api|messages|octopus)\.shortcut$/.test(c.req.path))
    return error(404, "Not found");
  const asset = await c.env.ASSETS.fetch(c.req.raw);
  if (!asset.ok || asset.headers.get("Content-Type")?.includes("text/html"))
    return error(404, "Not found");
  return asset;
});
app.all("/api/auth/*", (c) => auth(c.req.raw, c.env));
app.all("/functions/v1/*", (c) =>
  shortcut(c.req.raw, c.env, c.executionCtx, (id) => changed(c.env, id))
);
app.get("/api/events", async (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket")
    return error(426, "WebSocket required");
  const account = await session(c.req.raw, c.env.DB);
  if (!account?.allowed) return error(401, "Sign in required");
  return subscribe(c.env, account.id, account.expires_at);
});
app.post("/api/action", async (c) => {
  const db = c.env.DB;
  const account = await session(c.req.raw, db);
  if (!account || c.req.header("X-Spendy-User") !== account.id)
    return error(401, "Sign in required");
  if (!account.allowed) return error(403, "Access revoked");
  if (c.req.header("Content-Type")?.split(";")[0] !== "application/json")
    return error(415, "Expected JSON");
  if (Number(c.req.header("Content-Length")) > 65536) return error(413, "Request too large");
  const body = await c.req
    .json<{ action: string; params: Record<string, unknown> }>()
    .catch(() => null);
  if (
    !body ||
    typeof body.action !== "string" ||
    !body.params ||
    typeof body.params !== "object" ||
    Array.isArray(body.params)
  )
    return error(400, "Invalid request");
  const { action, params } = body;
  const id = account.id;
  let data: unknown;
  try {
    if (action === "language.get")
      data = await db.prepare("SELECT lang FROM users WHERE id=?").bind(id).first("lang");
    else if (action === "language.set") {
      const lang = params.lang;
      if (lang !== "en" && lang !== "zh-HK" && lang !== "system")
        return error(400, "Invalid language");
      await db.prepare("UPDATE users SET lang=? WHERE id=? AND lang<>?").bind(lang, id, lang).run();
    } else if (action.startsWith("token.") || action.startsWith("push."))
      data = await integrationAction(c.env, id, action, params);
    else data = await dataAction(db, id, action, params);
  } catch (e) {
    if (e instanceof Error && /D1_ERROR|D1_EXEC_ERROR|D1_TYPE_ERROR/.test(e.message))
      return error(500, "Database operation failed");
    return error(400, "Unable to complete request");
  }
  if (mutations.has(action)) c.executionCtx.waitUntil(changed(c.env, id));
  return Response.json({ data: data ?? null });
});
app.onError(() => error(500, "Service unavailable"));
app.notFound(() => error(404, "Not found"));
export default app;
