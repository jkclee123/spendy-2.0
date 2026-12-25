// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, it, vi } from "vitest";
import { PushNotificationSettings } from "@/components/settings/PushNotificationSettings";
import zhHK from "../../messages/zh-HK.json";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

it("uses only the current browser subscription when loading and toggling notifications", async () => {
  const endpoint = "https://web.push.apple.com/current";
  const publicKey = "A".repeat(87);
  const authKey = "A".repeat(22);
  const close = vi.fn();
  let active = true;
  const subscription = {
    endpoint,
    unsubscribe: vi.fn(() => {
      active = false;
      return Promise.resolve(true);
    }),
    toJSON: () => ({ keys: { p256dh: publicKey, auth: authKey } }),
  };
  const registration = {
    pushManager: {
      getSubscription: () => Promise.resolve(active ? subscription : null),
      subscribe: vi.fn(() => {
        active = true;
        return Promise.resolve(subscription);
      }),
    },
    getNotifications: () => Promise.resolve([{ close }]),
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve(registration), getRegistration: () => registration },
  });
  vi.stubGlobal("Notification", { permission: "granted" });
  vi.stubGlobal("PushManager", class {});
  const actions: unknown[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (url.endsWith("/push-config")) return Promise.resolve(Response.json({ publicKey }));
    actions.push(JSON.parse(String(init?.body)));
    return Promise.resolve(Response.json({ data: true }));
  });
  const i18n = createInstance();
  await i18n.init({
    lng: "zh-HK",
    resources: { "zh-HK": { settings: zhHK.settings } },
  });
  render(
    <I18nextProvider i18n={i18n}>
      <PushNotificationSettings userId="account" />
    </I18nextProvider>
  );

  const { disable, enable } = zhHK.settings.pushNotifications;
  const disableButton = await screen.findByRole("button", { name: disable });
  expect(screen.getAllByRole("button")).toEqual([disableButton]);
  expect(actions).toEqual([{ action: "push.status", params: { endpoint } }]);
  fireEvent.click(disableButton);

  const enableButton = await screen.findByRole<HTMLButtonElement>("button", { name: enable });
  await waitFor(() => expect(enableButton.disabled).toBe(false));
  fireEvent.click(enableButton);
  await screen.findByRole("button", { name: disable });
  expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(registration.pushManager.subscribe).toHaveBeenCalledTimes(1);
  expect(actions.slice(1)).toEqual([
    { action: "push.remove", params: { endpoint } },
    {
      action: "push.save",
      params: {
        endpoint,
        p256dh: publicKey,
        auth_key: authKey,
        device_language: navigator.language.startsWith("zh") ? "zh-HK" : "en",
      },
    },
  ]);
});
