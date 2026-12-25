import { expect, it } from "vitest";

import type { Env } from "../../worker/env";
import { integrationAction } from "../../worker/integrations";
import { hashApiToken, importApiToken } from "../../worker/tokens";
import { testDb } from "../d1";

it("generates one token on concurrent first access and stores only its digest and ciphertext", async () => {
  const DB = await testDb();
  await DB.exec(
    `INSERT INTO users (id, google_sub, email, name, created_at)
     VALUES ('user-1', 'sub-1', 'user@example.com', 'User', 0)`
  );
  const env = { DB, TOKEN_ENCRYPTION_KEY: btoa("k".repeat(32)) } as Env;
  const tokens = await Promise.all(
    Array.from({ length: 8 }, () => integrationAction(env, "user-1", "token.get", {}))
  );
  const [token] = tokens;
  if (typeof token !== "string") throw new Error("Missing API token");
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(tokens).toEqual(Array(8).fill(token));

  const stored = await DB.prepare("SELECT token_hash, token_ciphertext FROM api_tokens").first();
  expect(stored?.token_hash).toBe(await hashApiToken(token));
  expect(stored?.token_ciphertext).not.toBe(token);
  expect(JSON.stringify(stored)).not.toContain(token);

  const wrongKey = { ...env, TOKEN_ENCRYPTION_KEY: btoa("b".repeat(32)) };
  await expect(integrationAction(wrongKey, "user-1", "token.get", {})).rejects.toThrow();
});

it("preserves the exact imported token alphabet and padding until rotated", async () => {
  const DB = await testDb();
  await DB.exec(
    `INSERT INTO users (id, google_sub, email, name, created_at)
     VALUES ('user-1', 'sub-1', 'user@example.com', 'User', 0)`
  );
  const env = { DB, TOKEN_ENCRYPTION_KEY: btoa("k".repeat(32)) } as Env;
  const legacyToken = "/+_-" + "a".repeat(39) + "=";
  await importApiToken(env, "user-1", legacyToken);
  expect(await integrationAction(env, "user-1", "token.get", {})).toBe(legacyToken);

  const rotated = await integrationAction(env, "user-1", "token.rotate", {});
  expect(rotated).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(rotated).not.toBe(legacyToken);
  expect(await integrationAction(env, "user-1", "token.get", {})).toBe(rotated);
  const saved = await DB.prepare("SELECT token_hash FROM api_tokens WHERE user_id = ?")
    .bind("user-1")
    .first<string>("token_hash");
  expect(saved).toBe(await hashApiToken(String(rotated)));
});
