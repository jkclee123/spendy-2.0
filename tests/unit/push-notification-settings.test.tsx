// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, it, vi } from "vitest";
import { PagePreviewContext } from "@/components/layout/PagePreviewContext";
import { PushNotificationSettings } from "@/components/settings/PushNotificationSettings";
import { ToastProvider } from "@/components/ui/Toast";
import { clearPushStatus } from "@/lib/pushStatusCache";
import en from "../../messages/en.json";
import zhHK from "../../messages/zh-HK.json";

const userId = "account";
const endpoint = "https://web.push.apple.com/current";
const publicKey = "B" + "A".repeat(86);
const applicationServerKey = Uint8Array.from(atob(publicKey), (char) => char.charCodeAt(0));
const authKey = "A".repeat(22);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearPushStatus(userId);
  localStorage.clear();
  Reflect.deleteProperty(navigator, "serviceWorker");
  Reflect.deleteProperty(navigator, "standalone");
});

async function renderSettings(language: "en" | "zh-HK" = "en", preview = false) {
  const i18n = createInstance();
  await i18n.init({ lng: language, resources: { en, "zh-HK": zhHK } });
  render(
    <I18nextProvider i18n={i18n}>
      <ToastProvider>
        <PagePreviewContext.Provider value={preview}>
          <PushNotificationSettings userId={userId} />
        </PagePreviewContext.Provider>
      </ToastProvider>
    </I18nextProvider>
  );
  return screen.getByRole("switch", {
    name: language === "zh-HK" ? "通知" : "Notification",
  });
}

function mockPush(initiallySubscribed = false, key = applicationServerKey) {
  const close = vi.fn();
  let subscribed = initiallySubscribed;
  const subscription = {
    endpoint,
    options: { applicationServerKey: key.buffer },
    unsubscribe: vi.fn(() => {
      subscribed = false;
      return Promise.resolve(true);
    }),
    toJSON: () => ({ keys: { p256dh: publicKey, auth: authKey } }),
  };
  const getSubscription = vi.fn(() => Promise.resolve(subscribed ? subscription : null));
  const subscribe = vi.fn(() => {
    subscribed = true;
    return Promise.resolve(subscription);
  });
  const registration = {
    pushManager: { getSubscription, subscribe },
    getNotifications: () => Promise.resolve([{ close }]),
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve(registration), getRegistration: () => registration },
  });
  const notification: { permission: NotificationPermission } = { permission: "granted" };
  vi.stubGlobal("Notification", notification);
  vi.stubGlobal("PushManager", class {});
  const actions: unknown[] = [];
  const fetchConfig = vi.fn(async () => Response.json({ publicKey }));
  const sendAction = vi.fn(async () => Response.json({ data: true }));
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (url.endsWith("/push-config")) return fetchConfig();
    actions.push(JSON.parse(String(init?.body)));
    expect(new Headers(init?.headers).get("X-Spendy-User")).toBe(userId);
    return sendAction();
  });
  return {
    actions,
    close,
    fetchConfig,
    getSubscription,
    notification,
    sendAction,
    subscribe,
    unsubscribe: subscription.unsubscribe,
  };
}

async function waitForReady(toggle: HTMLElement, checked: boolean) {
  await waitFor(() => {
    expect(toggle.getAttribute("aria-busy")).toBe("false");
    expect(toggle.getAttribute("aria-checked")).toBe(String(checked));
  });
}

it("switches only the current browser subscription for the signed-in account", async () => {
  const { actions, close, subscribe, unsubscribe } = mockPush(true);
  const toggle = await renderSettings("zh-HK");
  expect(screen.getByRole("heading", { name: "通知" }).parentElement?.textContent).toBe("通知");
  expect(toggle.getAttribute("aria-busy")).toBe("true");
  fireEvent.click(toggle);
  expect(subscribe).not.toHaveBeenCalled();

  await waitForReady(toggle, true);
  expect(actions).toEqual([{ action: "push.status", params: { endpoint } }]);
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-checked")).toBe("true");

  await waitForReady(toggle, false);
  expect(localStorage.getItem("spendy:push-status:account")).toBe("false");
  fireEvent.click(toggle);
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await waitForReady(toggle, true);
  expect(localStorage.getItem("spendy:push-status:account")).toBe("true");
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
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

it("keeps the confirmed position through previews and refreshes silently on return", async () => {
  const { getSubscription } = mockPush(true);
  const first = await renderSettings();
  await waitForReady(first, true);
  expect(first.dataset.animate).toBe("true");
  cleanup();

  const preview = await renderSettings("en", true);
  expect(preview.getAttribute("aria-checked")).toBe("true");
  expect(preview.dataset.animate).toBe("false");
  expect(getSubscription).toHaveBeenCalledTimes(1);
  cleanup();

  getSubscription.mockResolvedValueOnce(null);
  const returning = await renderSettings();
  expect(returning.getAttribute("aria-busy")).toBe("true");
  expect(returning.getAttribute("aria-checked")).toBe("true");
  expect(returning.dataset.animate).toBe("false");
  await waitForReady(returning, false);
  expect(returning.dataset.animate).toBe("false");

  fireEvent.click(returning);
  await waitForReady(returning, true);
  expect(returning.dataset.animate).toBe("true");
  cleanup();

  const reopened = await renderSettings();
  expect(reopened.getAttribute("aria-checked")).toBe("true");
  expect(reopened.dataset.animate).toBe("false");
  await waitForReady(reopened, true);
});

it.each([true, false])(
  "restores %s from local storage before rechecking silently",
  async (cached) => {
    localStorage.setItem("spendy:push-status:account", String(cached));
    mockPush(!cached);
    const toggle = await renderSettings();
    expect(toggle.getAttribute("aria-busy")).toBe("true");
    expect(toggle.getAttribute("aria-checked")).toBe(String(cached));
    await waitForReady(toggle, !cached);
    expect(toggle.dataset.animate).toBe("false");
    expect(localStorage.getItem("spendy:push-status:account")).toBe(String(!cached));
  }
);

it("remembers the confirmed position in memory when storage is unavailable", async () => {
  vi.stubGlobal("localStorage", undefined);
  mockPush(true);
  await waitForReady(await renderSettings(), true);
  cleanup();

  const returning = await renderSettings();
  expect(returning.getAttribute("aria-checked")).toBe("true");
  await waitForReady(returning, true);
  expect(returning.dataset.animate).toBe("false");
});

it("does not display another account's notification state", async () => {
  mockPush();
  localStorage.setItem("spendy:push-status:another-account", "true");
  const toggle = await renderSettings();
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await waitForReady(toggle, false);
});

it("replaces a migrated subscription bound to a different VAPID key on the next tap", async () => {
  const previous = applicationServerKey.slice();
  previous[64] = 1;
  const { actions, subscribe, unsubscribe } = mockPush(true, previous);
  const toggle = await renderSettings();
  await waitForReady(toggle, false);
  expect(actions).toEqual([
    { action: "push.status", params: { endpoint } },
    { action: "push.remove", params: { endpoint } },
  ]);
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(subscribe).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey });
  await waitForReady(toggle, true);
});

it("preserves an existing subscription if the Worker configuration is unavailable", async () => {
  const { fetchConfig, unsubscribe } = mockPush(true);
  fetchConfig.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const toggle = await renderSettings();
  await waitForReady(toggle, true);
  expect(unsubscribe).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  await waitForReady(toggle, false);
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

it("leaves the preview switch inactive without reading or changing the browser subscription", async () => {
  const { getSubscription, fetchConfig, subscribe } = mockPush(true);
  const toggle = await renderSettings("en", true);
  expect(toggle.getAttribute("aria-disabled")).toBe("true");
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(toggle);
  expect(getSubscription).not.toHaveBeenCalled();
  expect(fetchConfig).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each(["unsupported", "install"] as const)(
  "shows localized %s instructions on tap",
  async (key) => {
    if (key === "install") {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: false });
    }
    const toggle = await renderSettings("zh-HK");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole("alert").textContent).toBe(zhHK.settings.pushNotifications[key]);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  }
);

it("checks permission again when the switch is tapped after a denial", async () => {
  const { notification, subscribe } = mockPush();
  notification.permission = "denied";
  const toggle = await renderSettings();
  await waitForReady(toggle, false);
  fireEvent.click(toggle);
  expect(screen.getByRole("alert").textContent).toBe(en.settings.pushNotifications.denied);
  expect(subscribe).not.toHaveBeenCalled();

  notification.permission = "granted";
  fireEvent.click(toggle);
  expect(subscribe).toHaveBeenCalledTimes(1);
  await waitForReady(toggle, true);
});

it("retries loading from the switch and subscribes on the next tap", async () => {
  const { fetchConfig, subscribe } = mockPush();
  fetchConfig.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const toggle = await renderSettings();
  expect((await screen.findByRole("alert")).textContent).toBe(
    en.settings.pushNotifications.loadError
  );
  await waitForReady(toggle, false);
  fireEvent.click(toggle);
  await waitForReady(toggle, false);
  expect(subscribe).not.toHaveBeenCalled();

  fireEvent.click(toggle);
  expect(subscribe).toHaveBeenCalledTimes(1);
  await waitForReady(toggle, true);
});

it("keeps the switch off when saving fails and retries on tap", async () => {
  const { sendAction, subscribe } = mockPush();
  sendAction.mockResolvedValueOnce(Response.json({ error: "Unable to save" }, { status: 500 }));
  const toggle = await renderSettings();
  await waitForReady(toggle, false);
  fireEvent.click(toggle);
  expect((await screen.findByRole("alert")).textContent).toBe(en.settings.pushNotifications.error);
  await waitForReady(toggle, false);

  fireEvent.click(toggle);
  expect(subscribe).toHaveBeenCalledTimes(2);
  await waitForReady(toggle, true);
});

it("checks whether the browser unsubscribed after a failed removal request", async () => {
  const { sendAction, unsubscribe } = mockPush(true);
  const toggle = await renderSettings();
  await waitForReady(toggle, true);
  sendAction.mockResolvedValueOnce(Response.json({ error: "Unable to remove" }, { status: 500 }));
  fireEvent.click(toggle);
  expect((await screen.findByRole("alert")).textContent).toBe(en.settings.pushNotifications.error);
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  await waitForReady(toggle, false);
});
