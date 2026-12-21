import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const script = readFileSync("public/push-notifications.js", "utf8");
const origin = "https://example.org";
const transactionsUrl = origin + "/transactions";
const payload = { title: "Saved", body: "New transaction" };
const notificationOptions = { body: payload.body, icon: "/icons/icon-192x192.png" };

function createWorker() {
  const handlers = new Map<string, (event: object) => void>();
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const openWindow = vi.fn();
  const matchAll = vi
    .fn<() => Promise<{ url: string; focus: () => void }[]>>()
    .mockResolvedValue([]);
  const deleteDatabase = vi.fn();
  const self = {
    addEventListener: (name: string, handler: (event: object) => void) =>
      handlers.set(name, handler),
    registration: { showNotification },
    location: { origin },
    clients: { matchAll, openWindow },
  };
  runInNewContext(script, { self, indexedDB: { deleteDatabase }, URL });

  function dispatch(name: string, event: object) {
    const waitUntil = vi.fn<(task: Promise<unknown>) => void>();
    handlers.get(name)!({ ...event, waitUntil });
    return waitUntil;
  }

  function push(event: object) {
    const waitUntil = dispatch("push", event);
    expect(waitUntil).toHaveBeenCalledOnce();
    return waitUntil.mock.calls[0][0];
  }

  async function click() {
    const close = vi.fn();
    const waitUntil = dispatch("notificationclick", { notification: { close } });
    expect(close).toHaveBeenCalledOnce();
    expect(waitUntil).toHaveBeenCalledOnce();
    await waitUntil.mock.calls[0][0];
  }

  return { showNotification, openWindow, matchAll, deleteDatabase, dispatch, push, click };
}

it.each([payload, { ...payload, web_push: 8030, mutable: true, notification: {} }])(
  "displays a raw push using its top-level title and body",
  async (data) => {
    const worker = createWorker();
    await worker.push({ data: { json: () => data } });
    expect(worker.showNotification).toHaveBeenCalledExactlyOnceWith(
      payload.title,
      notificationOptions
    );
  }
);

it("replaces a proposed declarative notification with the Transactions navigation URL", async () => {
  const worker = createWorker();
  await worker.push({
    data: null,
    notification: { ...payload, navigate: "https://untrusted.example/", data: { obsolete: true } },
  });
  expect(worker.showNotification).toHaveBeenCalledExactlyOnceWith(payload.title, {
    ...notificationOptions,
    navigate: transactionsUrl,
  });
});

it("ignores missing, malformed, and incomplete push data", async () => {
  const worker = createWorker();
  await worker.push({ data: null });
  await worker.push({ data: { json: () => JSON.parse("invalid") } });
  await worker.push({ data: { json: () => ({ title: payload.title }) } });
  expect(worker.showNotification).not.toHaveBeenCalled();
});

it("handles a rejected display request", async () => {
  const worker = createWorker();
  worker.showNotification.mockRejectedValueOnce(new TypeError());
  await expect(worker.push({ data: { json: () => payload } })).resolves.toBeUndefined();
  expect(worker.showNotification).toHaveBeenCalledOnce();
});

it("focuses an existing Transactions window", async () => {
  const worker = createWorker();
  const focus = vi.fn();
  worker.matchAll.mockResolvedValueOnce([{ url: transactionsUrl, focus }]);
  await worker.click();
  expect(worker.matchAll).toHaveBeenCalledExactlyOnceWith({
    type: "window",
    includeUncontrolled: true,
  });
  expect(focus).toHaveBeenCalledOnce();
  expect(worker.openWindow).not.toHaveBeenCalled();
});

it("opens Transactions if no window is already there", async () => {
  const worker = createWorker();
  const focus = vi.fn();
  worker.matchAll.mockResolvedValueOnce([{ url: origin + "/settings", focus }]);
  await worker.click();
  expect(worker.openWindow).toHaveBeenCalledExactlyOnceWith(transactionsUrl);
  expect(focus).not.toHaveBeenCalled();
});

it("requests deletion of only the legacy database without extending activation", () => {
  const worker = createWorker();
  const waitUntil = worker.dispatch("activate", {});
  expect(worker.deleteDatabase).toHaveBeenCalledExactlyOnceWith("spendy-notification-history");
  expect(waitUntil).not.toHaveBeenCalled();
});

it("continues activation if storage is unavailable", () => {
  const worker = createWorker();
  worker.deleteDatabase.mockImplementationOnce(() => {
    throw new Error("Storage disabled");
  });
  expect(() => worker.dispatch("activate", {})).not.toThrow();
});
