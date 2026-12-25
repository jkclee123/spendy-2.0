import { expect, it } from "vitest";
import { auth, login, session } from "../../worker/auth";
import type { Env } from "../../worker/env";
import { testDb } from "../d1";

const profile = { sub: "google-1", name: "One", email: "Owner@Example.com", image: null };
async function setup() {
  const DB = await testDb();
  return {
    DB,
    OWNER_EMAIL: "owner@example.com",
    GOOGLE_CLIENT_ID: "client",
    GOOGLE_CLIENT_SECRET: "secret",
  } as Env;
}
function request(path: string, token: string, method = "GET") {
  return new Request("https://spendy.example/api/auth/" + path, {
    method,
    headers: { cookie: "__Host-spendy-session=" + token },
  });
}
it("bootstraps only the verified owner, preserves categories and respects revocation", async () => {
  const env = await setup();
  expect(await login(env, { ...profile, email: "other@example.com" })).toBeNull();
  const token = await login(env, profile);
  if (!token) throw new Error("Expected session");
  const account = await session(request("me", token), env.DB);
  expect(account?.email).toBe("owner@example.com");
  expect(await login(env, profile)).toBeTruthy();
  expect(await env.DB.prepare("SELECT count(*) AS n FROM user_categories").first("n")).toBe(2);
  await expect(login(env, { ...profile, sub: "someone-else" })).rejects.toThrow();
  await env.DB.prepare("DELETE FROM allowed_emails").run();
  expect(await login(env, profile)).toBeNull();
  expect((await auth(request("me", token), env)).status).toBe(403);
});
it("expires and revokes sessions independently", async () => {
  const env = await setup();
  const token = await login(env, profile);
  const token2 = await login(env, profile);
  if (!token || !token2) throw new Error("Expected sessions");
  const logout = await auth(request("logout", token, "POST"), env);
  expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
  expect(await session(request("me", token), env.DB)).toBeNull();
  expect(await session(request("me", token2), env.DB)).toBeTruthy();
  await env.DB.prepare("UPDATE sessions SET expires_at=0").run();
  expect(await session(request("me", token2), env.DB)).toBeNull();
});
it("binds OAuth to a browser and rejects a mismatched callback before exchanging a code", async () => {
  const env = await setup();
  const response = await auth(request("google", ""), env);
  const url = new URL(response.headers.get("location")!);
  expect(url.origin).toBe("https://accounts.google.com");
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(response.headers.get("set-cookie")).toContain("HttpOnly");
  expect(response.headers.get("set-cookie")).toContain("Secure");
  expect((await auth(request("callback?state=bad&code=x", ""), env)).headers.get("location")).toBe(
    "/login?error=auth_failed"
  );
});

it("exchanges a browser-bound code, verifies a signed Google ID token and consumes state once", async () => {
  const { SignJWT, generateKeyPair, exportJWK } = await import("jose");
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const env = await setup();
  const start = await auth(request("google", ""), env);
  const params = new URL(start.headers.get("Location")!).searchParams;
  const callback = new Request(
    "https://spendy.example/api/auth/callback?code=example&state=" + params.get("state"),
    { headers: { Cookie: start.headers.get("Set-Cookie")!.split(";")[0] } }
  );
  const token = await new SignJWT({
    email: profile.email,
    email_verified: true,
    nonce: params.get("nonce"),
  })
    .setProtectedHeader({ alg: "RS256", kid: "one" })
    .setAudience("client")
    .setIssuer("https://accounts.google.com")
    .setIssuedAt()
    .setExpirationTime("1m")
    .setSubject(profile.sub)
    .sign(privateKey);
  const original = globalThis.fetch;
  const hits: string[] = [];
  try {
    globalThis.fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const url = String(input);
        hits.push(url);
        if (url === "https://oauth2.googleapis.com/token") {
          const body = init?.body as URLSearchParams;
          expect(body.get("code_verifier")?.length).toBe(43);
          return Response.json({ id_token: token });
        }
        if (url === "https://www.googleapis.com/oauth2/v3/certs")
          return Response.json({
            keys: [{ ...(await exportJWK(publicKey)), kid: "one", alg: "RS256" }],
          });
        throw new Error("Unexpected request");
      },
      { preconnect: original.preconnect }
    );
    const response = await auth(callback, env);
    expect(response.headers.get("Location")).toBe("/");
    expect(response.headers.get("Set-Cookie")).toContain("__Host-spendy-session=");
    expect((await auth(callback, env)).headers.get("Location")).toBe("/login?error=auth_failed");
    expect(hits).toHaveLength(2);
  } finally {
    globalThis.fetch = original;
  }
});
