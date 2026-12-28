import { createRemoteJWKSet, jwtVerify, base64url } from "jose";
import type { Env } from "./env";

const keys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const lifetime = 30 * 86400;
const random = () => base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
const hash = async (value: string) =>
  base64url.encode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))
  );
const normalize = (email: string) => email.trim().toLowerCase();
const prefix = (request: Request) =>
  new URL(request.url).protocol === "https:" ? "__Host-spendy-" : "spendy-";
function cookie(request: Request, key: string, value: string, age: number) {
  return (
    prefix(request) +
    key +
    "=" +
    value +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    age +
    (prefix(request).startsWith("__") ? "; Secure" : "")
  );
}
function readCookie(request: Request, key: string) {
  const marker = prefix(request) + key + "=";
  return request.headers
    .get("Cookie")
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(marker))
    ?.slice(marker.length);
}
function redirect(path: string, ...cookies: string[]) {
  const headers = new Headers({ location: path, "Cache-Control": "no-store" });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(null, { status: 302, headers });
}

interface Identity {
  sub: string;
  email: string;
  name: string;
  image: string | null;
}
export async function login(env: Env, identity: Identity) {
  const db = env.DB;
  const email = normalize(identity.email);
  const now = Date.now();
  const owner = normalize(env.OWNER_EMAIL ?? "");
  if (owner && owner === email) {
    // Only bootstrap a pristine installation. Removing the owner later must revoke access.
    await db.batch([
      db
        .prepare(
          "INSERT OR IGNORE INTO allowed_emails(normalized_email) SELECT ? WHERE NOT EXISTS(SELECT 1 FROM installation) AND NOT EXISTS(SELECT 1 FROM users)"
        )
        .bind(owner),
      db.prepare("INSERT OR IGNORE INTO installation(id,initialized_at) VALUES(1,?)").bind(now),
    ]);
  }
  const id = crypto.randomUUID();
  const secret = random();
  const created = await db.batch([
    db
      .prepare(
        `INSERT INTO users(id,google_sub,email,name,image,lang,created_at)
 SELECT ?,?,?,?,?, 'system',? FROM allowed_emails WHERE normalized_email=?
 ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email,name=excluded.name,image=excluded.image`
      )
      .bind(id, identity.sub, email, identity.name, identity.image, now, email),
    ...[
      ["🍗", "Restaurant", "食飯"],
      ["🚃", "Transport", "搭車"],
    ].map(([emoji, en, zh], index) =>
      db
        .prepare(
          `INSERT INTO user_categories(id,user_id,type,is_active,emoji,en_name,zh_name,created_at)
 SELECT ?,id,'expense',1,?,?,?,? FROM users WHERE id=?`
        )
        .bind(crypto.randomUUID(), emoji, en, zh, now + index, id)
    ),
    db.prepare("DELETE FROM sessions WHERE expires_at<=?").bind(now),
    db
      .prepare(
        `INSERT INTO sessions(token_hash,user_id,expires_at)
 SELECT ?,id,? FROM users JOIN allowed_emails ON normalized_email=email WHERE google_sub=? AND email=?`
      )
      .bind(await hash(secret), now + lifetime * 1000, identity.sub, email),
  ]);
  return created[created.length - 1].meta.changes === 1 ? secret : null;
}

export async function session(request: Request, db: D1Database) {
  const secret = readCookie(request, "session");
  if (!secret) return null;
  return db
    .prepare(
      `SELECT u.id,u.email,u.name,u.image,s.expires_at,a.normalized_email AS allowed
 FROM sessions s JOIN users u ON s.user_id=u.id LEFT JOIN allowed_emails a ON a.normalized_email=u.email
 WHERE s.token_hash=? AND s.expires_at>?`
    )
    .bind(await hash(secret), Date.now())
    .first<{
      id: string;
      email: string;
      name: string;
      image: string | null;
      expires_at: number;
      allowed: string | null;
    }>();
}

export async function auth(request: Request, env: Env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const callback = url.origin + "/api/auth/callback";
  const db = env.DB;
  if (path === "/api/auth/logout" && request.method === "POST") {
    const expected = request.headers.get("X-Spendy-User");
    if (expected && (await session(request, db))?.id !== expected)
      return Response.json({ error: "Session changed" }, { status: 401 });
    const token = readCookie(request, "session");
    if (token)
      await db
        .prepare("DELETE FROM sessions WHERE token_hash=?")
        .bind(await hash(token))
        .run();
    return Response.json(
      { user: null },
      { headers: { "Set-Cookie": cookie(request, "session", "", 0) } }
    );
  }
  if (request.method !== "GET") return new Response(null, { status: 405 });
  if (path === "/api/auth/me") {
    const user = await session(request, db);
    if (user && !user.allowed)
      return Response.json({ user: null, error: "not_allowed" }, { status: 403 });
    return Response.json({
      expiresAt: user?.expires_at,
      user: user
        ? {
            id: user.id,
            email: user.email,
            user_metadata: { full_name: user.name, name: user.name, avatar_url: user.image },
          }
        : null,
    });
  }
  if (path === "/api/auth/google") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET)
      return Response.json({ error: "Configure Google sign-in" }, { status: 503 });
    const state = random(),
      verifier = random(),
      nonce = random(),
      now = Date.now();
    await db.batch([
      db.prepare("DELETE FROM oauth_flows WHERE expires_at<=?").bind(now),
      db
        .prepare("INSERT INTO oauth_flows VALUES(?,?,?,?)")
        .bind(await hash(state), verifier, nonce, now + 600000),
    ]);
    const query = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: callback,
      response_type: "code",
      scope: "openid email profile",
      state,
      nonce,
      code_challenge: await hash(verifier),
      code_challenge_method: "S256",
    });
    return redirect(
      "https://accounts.google.com/o/oauth2/v2/auth?" + query.toString(),
      cookie(request, "state", state, 600)
    );
  }
  if (path !== "/api/auth/callback") return new Response(null, { status: 404 });
  const expired = cookie(request, "state", "", 0);
  const failed = () => redirect("/login?error=auth_failed", expired);
  const state = url.searchParams.get("state"),
    code = url.searchParams.get("code");
  if (!code || !state || state !== readCookie(request, "state")) return failed();
  try {
    const flow = await db
      .prepare(
        "DELETE FROM oauth_flows WHERE state_hash=? AND expires_at>? RETURNING verifier,nonce"
      )
      .bind(await hash(state), Date.now())
      .first<{ verifier: string; nonce: string }>();
    if (!flow) return failed();
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        code,
        code_verifier: flow.verifier,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: callback,
        grant_type: "authorization_code",
      }),
    });
    if (!response.ok) return failed();
    const tokens = (await response.json()) as { id_token: string };
    const { payload } = await jwtVerify(tokens.id_token, keys, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: env.GOOGLE_CLIENT_ID,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iat", "sub"],
    });
    if (
      !payload.sub ||
      payload.email_verified !== true ||
      typeof payload.email !== "string" ||
      payload.nonce !== flow.nonce
    )
      return failed();
    const secret = await login(env, {
      sub: payload.sub,
      email: payload.email,
      name: typeof payload.name === "string" ? payload.name : "User",
      image: typeof payload.picture === "string" ? payload.picture : null,
    });
    return secret
      ? redirect("/", expired, cookie(request, "session", secret, lifetime))
      : redirect("/login?error=not_allowed", expired);
  } catch {
    return failed();
  }
}
