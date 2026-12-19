// @vitest-environment jsdom

import { createHash, webcrypto } from "node:crypto";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PushNotificationSettings } from "@/components/settings/PushNotificationSettings";
import en from "../../messages/en.json";
import zhHK from "../../messages/zh-HK.json";

const { from, supportsPushNotifications } = vi.hoisted(() => ({
  from: vi.fn(),
  supportsPushNotifications: vi.fn(() => true),
}));

vi.mock("@/lib/supabase", () => ({ supabase: { from } }));
vi.mock("@/lib/pushNotifications", () => ({
  supportsPushNotifications,
  getPushSettings: vi.fn().mockResolvedValue({ enabled: true }),
  disablePushNotifications: vi.fn(),
  enablePushNotifications: vi.fn(),
}));

const userId = "account";
const current = "https://web.push.apple.com/private/current";
const target = "https://web.push.apple.com/private/target";
const sibling = "https://web.push.apple.com/private/sibling";
const foreign = "https://fcm.googleapis.com/private/foreign";
const lookalike = "https://fcm.googleapis.com.example.org/private/unknown";
const fingerprint = (endpoint: string) =>
  createHash("sha256").update(endpoint).digest("hex").slice(0, 12);
const removeButton = (endpoint: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name: new RegExp(fingerprint(endpoint)) });
const getSubscription = vi.fn();
const unsubscribe = vi.fn();
const confirm = vi.fn();

type Filters = Record<string, string>;

function database() {
  const rows = new Map([
    [current, userId],
    [target, userId],
    [sibling, userId],
    [lookalike, userId],
    [foreign, "other-account"],
  ]);
  const read = vi.fn((filters: Filters) =>
    [...rows]
      .filter(
        ([endpoint, owner]) =>
          owner === filters.user_id && (!filters.endpoint || endpoint === filters.endpoint)
      )
      .map(([endpoint]) => ({ endpoint }))
  );
  const deleteRows = vi.fn((filters: Filters) => {
    const data = read(filters);
    data.forEach(({ endpoint }) => rows.delete(endpoint));
    return data;
  });

  from.mockImplementation((table: string) => {
    expect(table).toBe("push_subscriptions");
    const filters: Filters = {};
    let operation = read;
    const query = {
      select: vi.fn((columns: string) => {
        expect(columns).toBe("endpoint");
        return query;
      }),
      eq(column: string, value: string) {
        filters[column] = value;
        return query;
      },
      order: () => query,
      limit: () => query,
      abortSignal: () => query,
      delete() {
        operation = deleteRows;
        return query;
      },
      async maybeSingle() {
        return { data: operation(filters)[0] ?? null, error: null };
      },
      then(
        resolve: (result: { data: ReturnType<typeof read>; error: null }) => void,
        reject: (error: unknown) => void
      ) {
        return Promise.resolve()
          .then(() => ({ data: operation(filters), error: null }))
          .then(resolve, reject);
      },
    };
    return query;
  });

  return { rows, read, deleteRows };
}

const english = en.settings.pushNotifications.subscriptions;
const chinese = zhHK.settings.pushNotifications.subscriptions;

async function openSettings(language = "en") {
  const i18n = createInstance();
  await i18n.init({
    lng: language,
    resources: { en: { settings: en.settings }, "zh-HK": { settings: zhHK.settings } },
  });
  render(
    <I18nextProvider i18n={i18n}>
      <PushNotificationSettings userId={userId} />
    </I18nextProvider>
  );
  expect(from).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: language === "en" ? english.view : chinese.view })
  );
}

beforeEach(() => {
  from.mockReset();
  getSubscription.mockReset().mockResolvedValue({ endpoint: current, unsubscribe });
  confirm.mockReset().mockReturnValue(true);
  supportsPushNotifications.mockReturnValue(true);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("confirm", confirm);
  vi.stubGlobal("Notification", { permission: "granted" });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: vi.fn().mockResolvedValue({ active: {}, pushManager: { getSubscription } }),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
  unsubscribe.mockClear();
});

describe("notification subscription manager", () => {
  it("loads on demand and shows localized providers and IDs while protecting the current subscription", async () => {
    database();
    await openSettings("zh-HK");
    const dialog = screen.getByRole("dialog", { name: chinese.title });
    const own = (await within(dialog).findByRole("heading", { name: chinese.current }))
      .parentElement!;
    expect(within(own).getByText(fingerprint(current))).toBeTruthy();
    expect(within(own).getByText(chinese.providers.apple, { exact: false })).toBeTruthy();
    expect(within(own).queryByRole("button")).toBeNull();
    expect(removeButton(target).disabled).toBe(false);
    expect(within(dialog).getByText(chinese.providers.unknown)).toBeTruthy();
    expect(within(dialog).queryByText(fingerprint(foreign))).toBeNull();
    expect(dialog.outerHTML).not.toContain("/private/");
  });

  it("requires confirmation and deletes only the selected endpoint for the account", async () => {
    const db = database();
    await openSettings();
    await screen.findByText(fingerprint(target));

    confirm.mockReturnValueOnce(false);
    fireEvent.click(removeButton(target));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(fingerprint(target)));
    expect(db.deleteRows).not.toHaveBeenCalled();

    fireEvent.click(removeButton(target));
    await screen.findByText(english.removed);
    await screen.findByText(fingerprint(sibling));
    expect(screen.queryByText(fingerprint(target))).toBeNull();
    expect(db.deleteRows).toHaveBeenCalledExactlyOnceWith({ user_id: userId, endpoint: target });
    expect([...db.rows.keys()]).toEqual([current, sibling, lookalike, foreign]);
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  it.each(["missing", "foreign", "lookup failed", "unsupported"])(
    "allows reading but blocks removal when the local subscription is %s",
    async (condition) => {
      const db = database();
      if (condition === "unsupported") supportsPushNotifications.mockReturnValue(false);
      else if (condition === "lookup failed") {
        getSubscription.mockRejectedValue(new Error("Push failed"));
      } else {
        getSubscription.mockResolvedValue(condition === "missing" ? null : { endpoint: foreign });
      }
      await openSettings();
      await screen.findByText(english.currentUnavailable);
      expect(removeButton(target).disabled).toBe(true);
      fireEvent.click(removeButton(target));
      expect(confirm).not.toHaveBeenCalled();
      expect(db.deleteRows).not.toHaveBeenCalled();
    }
  );

  it("protects the newly current subscription if it changes during account verification", async () => {
    const db = database();
    await openSettings();
    await screen.findByText(fingerprint(target));
    getSubscription
      .mockResolvedValue({ endpoint: target })
      .mockResolvedValueOnce({ endpoint: current });

    fireEvent.click(removeButton(target));

    await screen.findByText(english.unverified);
    const own = (await screen.findByRole("heading", { name: english.current })).parentElement!;
    expect(within(own).getByText(fingerprint(target))).toBeTruthy();
    expect(db.deleteRows).not.toHaveBeenCalled();
  });

  it("blocks removal if the installation is no longer registered to the account", async () => {
    const db = database();
    await openSettings();
    await screen.findByText(fingerprint(target));
    db.rows.delete(current);

    fireEvent.click(removeButton(target));

    await screen.findByText(english.unverified);
    await screen.findByText(english.currentUnavailable);
    expect(removeButton(target).disabled).toBe(true);
    expect(db.deleteRows).not.toHaveBeenCalled();
  });

  it("recovers from a list failure and refreshes after a failed removal", async () => {
    const db = database();
    db.read.mockImplementationOnce(() => {
      throw new Error("Load failed");
    });
    await openSettings();
    await screen.findByText(english.loadFailed);
    fireEvent.click(screen.getByRole("button", { name: english.retry }));
    await screen.findByText(fingerprint(target));

    db.deleteRows.mockImplementationOnce(() => {
      throw new Error("Delete failed");
    });
    fireEvent.click(removeButton(target));
    await screen.findByText(english.removeFailed);
    await screen.findByText(fingerprint(target));
    expect(removeButton(target).disabled).toBe(false);
    expect(db.rows.has(target)).toBe(true);
  });
});
