import { expect, it } from "vitest";

import type { Env } from "../../worker/env";
import { integrationAction, shortcut } from "../../worker/integrations";
import { testDb } from "../d1";

it("scopes push subscriptions to the signed-in account and verifies the current device", async () => {
  const DB = await testDb();
  await DB.exec(
    `INSERT INTO users (id, google_sub, email, name, created_at) VALUES
     ('user-1', 'sub-1', 'one@example.com', 'One', 0),
     ('user-2', 'sub-2', 'two@example.com', 'Two', 0)`
  );
  const env = { DB } as Env;
  const own = (action: string, params: Record<string, unknown>) =>
    integrationAction(env, "user-1", action, params);
  const other = (action: string, params: Record<string, unknown>) =>
    integrationAction(env, "user-2", action, params);
  const keys = { p256dh: "A".repeat(87), auth_key: "A".repeat(22), device_language: "en" };
  const currentEndpoint = "https://fcm.googleapis.com/current";
  const endpoint = "https://web.push.apple.com/to-remove";
  const foreignEndpoint = "https://updates.push.services.mozilla.com/other";

  await own("push.save", { endpoint: currentEndpoint, ...keys });
  await own("push.save", { endpoint, ...keys });
  await other("push.save", { endpoint: foreignEndpoint, ...keys });
  await expect(other("push.save", { endpoint, ...keys })).rejects.toThrow();
  await expect(
    own("push.save", { endpoint: "https://example.com/to-remove", ...keys })
  ).rejects.toThrow();
  expect(await own("push.list", {})).toEqual([currentEndpoint, endpoint]);
  expect(await other("push.list", {})).toEqual([foreignEndpoint]);
  expect(await own("push.remove", { endpoint, currentEndpoint: foreignEndpoint })).toBe(false);
  expect(await own("push.remove", { endpoint: currentEndpoint, currentEndpoint })).toBe(false);
  await expect(
    own("push.remove", { endpoint: foreignEndpoint, currentEndpoint })
  ).rejects.toThrow();
  expect(await own("push.remove", { endpoint, currentEndpoint })).toBe(true);
  expect(await own("push.remove", { endpoint: currentEndpoint })).toBe(true);
  expect(await own("push.list", {})).toEqual([]);
  expect(await other("push.list", {})).toEqual([foreignEndpoint]);
});

it("exposes the VAPID public key only with a complete configuration", async () => {
  const request = new Request(
    "https://spendy.example.com/functions/v1/create-transaction/push-config"
  );
  const env = {
    WEB_PUSH_PUBLIC_KEY: "public",
    WEB_PUSH_PRIVATE_KEY: "private",
    WEB_PUSH_SUBJECT: "mailto:owner@example.com",
  } as Env;
  const ctx = { waitUntil: () => {} };
  const response = await shortcut(request, env, ctx, async () => {});
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ publicKey: "public" });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");

  const disabled = { ...env, WEB_PUSH_PRIVATE_KEY: "" };
  expect((await shortcut(request, disabled, ctx, async () => {})).status).toBe(503);
});
