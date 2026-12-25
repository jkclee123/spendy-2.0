import type { Env } from "./env";

type TokenKey = Pick<Env, "TOKEN_ENCRYPTION_KEY">;
type TokenEnv = Pick<Env, "DB" | "TOKEN_ENCRYPTION_KEY">;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const ivLength = 12;

// Imported tokens must keep their original alphabet and padding.
export const tokenPattern = "[A-Za-z0-9+/_-]{43}=?";

function encodeBase64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes));
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

async function encryptionKey(env: TokenKey) {
  const key = decodeBase64(env.TOKEN_ENCRYPTION_KEY);
  if (key.length !== 32) throw new Error("Invalid API token encryption key");
  return crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function hashApiToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return encodeBase64(new Uint8Array(digest));
}

export async function prepareApiToken(env: TokenKey, userId: string, token: string) {
  if (!new RegExp(`^${tokenPattern}$`).test(token)) throw new Error("Invalid API token");

  const key = await encryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(ivLength));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(userId) },
      key,
      encoder.encode(token)
    )
  );
  const sealed = new Uint8Array(iv.length + encrypted.length);
  sealed.set(iv);
  sealed.set(encrypted, iv.length);
  return { token_hash: await hashApiToken(token), token_ciphertext: encodeBase64(sealed) };
}

export async function importApiToken(env: TokenEnv, userId: string, token: string) {
  const { token_hash, token_ciphertext } = await prepareApiToken(env, userId, token);
  await env.DB.prepare(
    `INSERT INTO api_tokens (user_id, token_hash, token_ciphertext)
     VALUES (?1, ?2, ?3)
     ON CONFLICT (user_id) DO UPDATE SET
       token_hash = excluded.token_hash, token_ciphertext = excluded.token_ciphertext`
  )
    .bind(userId, token_hash, token_ciphertext)
    .run();
}

function generateToken() {
  return encodeBase64(crypto.getRandomValues(new Uint8Array(32)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function rotateApiToken(env: TokenEnv, userId: string) {
  const token = generateToken();
  await importApiToken(env, userId, token);
  return token;
}

export async function getApiToken(env: TokenEnv, userId: string) {
  const read = env.DB.prepare("SELECT token_ciphertext FROM api_tokens WHERE user_id = ?").bind(
    userId
  );
  let sealed = await read.first<string>("token_ciphertext");
  if (sealed === null) {
    const token = generateToken();
    const { token_hash, token_ciphertext } = await prepareApiToken(env, userId, token);
    const inserted = await env.DB.prepare(
      `INSERT INTO api_tokens (user_id, token_hash, token_ciphertext)
       VALUES (?1, ?2, ?3) ON CONFLICT (user_id) DO NOTHING
       RETURNING token_ciphertext`
    )
      .bind(userId, token_hash, token_ciphertext)
      .first<string>("token_ciphertext");
    if (inserted !== null) return token;
    sealed = await read.first<string>("token_ciphertext");
    if (sealed === null) throw new Error("API token unavailable");
  }

  return decryptApiToken(env, userId, sealed);
}

export async function decryptApiToken(env: TokenKey, userId: string, sealed: string) {
  const bytes = decodeBase64(sealed);
  const key = await encryptionKey(env);
  const token = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: bytes.subarray(0, ivLength),
      additionalData: encoder.encode(userId),
    },
    key,
    bytes.subarray(ivLength)
  );
  return decoder.decode(token);
}
