// @vitest-environment jsdom

import { createECDH, createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import webPush from "web-push";

import { decryptApiToken, prepareApiToken } from "../../worker/tokens";

const html = readFileSync(new URL("../../docs/setup/spendy-keys.html", import.meta.url), "utf8");
const secretNames = [
  "TOKEN_ENCRYPTION_KEY",
  "WEB_PUSH_PUBLIC_KEY",
  "WEB_PUSH_PRIVATE_KEY",
] as const;

function parsePage() {
  return new DOMParser().parseFromString(html, "text/html");
}

function runPage(clipboard?: Pick<Clipboard, "writeText">) {
  const page = parsePage();
  const script = page.querySelector("script")!.textContent;
  document.body.replaceChildren(...page.body.children);
  runInNewContext(script, { btoa, atob, crypto: webcrypto, document, navigator: { clipboard } });
  return {
    generate: document.querySelector<HTMLButtonElement>("#generate")!,
    fields: secretNames.map((name) => document.querySelector<HTMLInputElement>(`#${name}`)!),
    copyButtons: Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-copy]")),
    results: document.querySelector<HTMLElement>("#keys")!,
    status: document.querySelector<HTMLElement>("#status")!,
  };
}

afterEach(() => {
  document.body.replaceChildren();
});

it("allows only the bundled script and stylesheet under the offline policy", () => {
  const page = parsePage();
  const [script] = page.querySelectorAll("script");
  const [style] = page.querySelectorAll("style");
  const scriptHash = createHash("sha256").update(script.textContent).digest("base64");
  const styleHash = createHash("sha256").update(style.textContent).digest("base64");
  const policy = page
    .querySelector('meta[http-equiv="Content-Security-Policy"]')!
    .getAttribute("content");
  expect(policy).toBe(
    `default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'sha256-${scriptHash}'; style-src 'sha256-${styleHash}'`
  );
  expect(page.querySelectorAll("script, style")).toHaveLength(2);
  expect(page.querySelectorAll("[src], [href]")).toHaveLength(0);
});

it("generates one set of keys that the Worker and Web Push accept", async () => {
  const writeText = vi.fn<Clipboard["writeText"]>().mockResolvedValue(undefined);
  const { generate, fields, copyButtons, results, status } = runPage({ writeText });
  expect(results.hidden).toBe(true);
  expect(fields.every((field) => field.readOnly && field.value === "")).toBe(true);
  generate.click();
  expect(generate.disabled).toBe(true);
  await waitFor(() => expect(results.hidden).toBe(false));
  expect(generate.hidden).toBe(true);

  const [encryptionKey, publicKey, privateKey] = fields.map((field) => field.value);
  expect(encryptionKey).toMatch(/^[\dA-Za-z+/]{43}=$/);
  expect(publicKey).toMatch(/^[\dA-Za-z_-]{87}$/);
  expect(privateKey).toMatch(/^[\dA-Za-z_-]{43}$/);

  const token = Buffer.alloc(32, 1).toString("base64url");
  const env = { TOKEN_ENCRYPTION_KEY: encryptionKey };
  const { token_ciphertext } = await prepareApiToken(env, "test-user", token);
  expect(await decryptApiToken(env, "test-user", token_ciphertext)).toBe(token);

  const ecdh = createECDH("prime256v1");
  const privateBytes = Buffer.from(privateKey, "base64url");
  const publicBytes = Buffer.from(publicKey, "base64url");
  expect(privateBytes).toHaveLength(32);
  expect(publicBytes).toHaveLength(65);
  expect(publicBytes[0]).toBe(4);
  ecdh.setPrivateKey(privateBytes);
  expect(publicBytes).toEqual(ecdh.getPublicKey());
  const headers = webPush.getVapidHeaders(
    "https://push.example.com",
    "mailto:owner@example.com",
    publicKey,
    privateKey,
    "aes128gcm"
  );
  expect(headers.Authorization).toContain(`k=${publicKey}`);

  generate.click();
  for (const [index, button] of copyButtons.entries()) {
    button.click();
    await waitFor(() => expect(status.textContent).toBe(`${secretNames[index]} copied.`));
  }
  expect(writeText.mock.calls).toEqual([[encryptionKey], [publicKey], [privateKey]]);
});

it("selects the requested key when clipboard access is unavailable", async () => {
  const { generate, fields, copyButtons, results, status } = runPage();
  generate.click();
  await waitFor(() => expect(results.hidden).toBe(false));
  copyButtons[2].click();
  expect(document.activeElement).toBe(fields[2]);
  expect(fields[2].selectionStart).toBe(0);
  expect(fields[2].selectionEnd).toBe(fields[2].value.length);
  expect(status.textContent).toContain("Use your device’s Copy command.");
});
