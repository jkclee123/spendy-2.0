import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { IDBFactory } from "fake-indexeddb";
import { expect, it, vi } from "vitest";
import { formatNotificationLog, type NotificationEntry } from "@/lib/notificationHistory";

const script = readFileSync("public/push-notifications.js", "utf8");
const payload = { title: "Saved", body: "Private purchase", notificationId: crypto.randomUUID() };

function createWorker(indexedDB = new IDBFactory()) {
  const handlers = new Map<string, (event: object) => void>();
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const openWindow = vi.fn();
  const self = {
    addEventListener: (name: string, handler: (event: object) => void) =>
      handlers.set(name, handler),
    registration: { showNotification },
    location: { origin: "https://example.org" },
    clients: { matchAll: async () => [], openWindow },
  };
  runInNewContext(script, { self, crypto, indexedDB, URL });

  async function dispatch(name: string, event: object) {
    const tasks: Promise<void>[] = [];
    handlers.get(name)!({ ...event, waitUntil: (task: Promise<void>) => tasks.push(task) });
    await Promise.all(tasks);
  }

  async function history(action = "read"): Promise<NotificationEntry[]> {
    const postMessage = vi.fn();
    await dispatch("message", {
      data: { type: `notification-history-${action}` },
      ports: [{ postMessage }],
    });
    return postMessage.mock.calls[0][0].entries;
  }

  const push = (data: object) => dispatch("push", { data: { json: () => data } });
  const tap = (id: string) =>
    dispatch("notificationclick", {
      notification: { close: vi.fn(), data: { notificationId: id } },
    });
  return { showNotification, openWindow, push, tap, history, dispatch };
}

it("keeps receipt, display and open times across worker restarts without the transaction", async () => {
  const database = new IDBFactory();
  const worker = createWorker(database);
  await worker.push(payload);
  expect(worker.showNotification).toHaveBeenCalledWith(
    payload.title,
    expect.objectContaining({
      body: payload.body,
      data: { notificationId: payload.notificationId },
    })
  );
  const restarted = createWorker(database);
  await restarted.tap(payload.notificationId);
  expect(restarted.openWindow).toHaveBeenCalledWith("https://example.org/transactions");
  const entries = await restarted.history();
  expect(entries).toEqual([
    {
      id: payload.notificationId,
      status: "accepted",
      receivedAt: expect.any(Number),
      displayAt: expect.any(Number),
      openedAt: expect.any(Number),
    },
  ]);
  const log = formatNotificationLog(entries, "granted", "active");
  expect(log).toContain(payload.notificationId);
  expect(log).not.toContain(payload.body);
  await restarted.history("clear");
  await restarted.tap(payload.notificationId);
  expect(await restarted.history()).toEqual([]);
});

it("records sanitized errors, malformed pushes and messages from the previous sender", async () => {
  const worker = createWorker();
  worker.showNotification.mockRejectedValueOnce(new DOMException(payload.body, "NotAllowedError"));
  await worker.push(payload);
  await worker.dispatch("push", { data: { json: () => JSON.parse("invalid") } });
  await worker.push({ title: "Legacy", body: "Legacy body" });
  const entries = await worker.history();
  expect(entries.map((item) => item.status)).toEqual(["accepted", "invalid", "failed"]);
  expect(entries[2].error).toBe("NotAllowedError");
  expect(JSON.stringify(entries)).not.toContain(payload.body);
  expect(worker.showNotification).toHaveBeenCalledTimes(2);
});

it.each(["accepted", "failed"])(
  "records a declarative push as %s after one display request",
  async (status) => {
    const worker = createWorker();
    if (status === "failed") worker.showNotification.mockRejectedValueOnce(new TypeError());
    await worker.dispatch("push", {
      data: null,
      notification: {
        title: payload.title,
        body: payload.body,
        navigate: "https://untrusted.example/",
        data: { notificationId: payload.notificationId },
      },
    });
    expect(worker.showNotification).toHaveBeenCalledExactlyOnceWith(payload.title, {
      body: payload.body,
      icon: "/icons/icon-192x192.png",
      navigate: "https://example.org/transactions",
      data: { notificationId: payload.notificationId },
    });
    expect(await worker.history()).toEqual([
      expect.objectContaining({ id: payload.notificationId, status }),
    ]);
  }
);

it("uses the legacy fields when the browser passes declarative JSON as raw push data", async () => {
  const worker = createWorker();
  await worker.push({ ...payload, web_push: 8030, mutable: true, notification: {} });
  expect(worker.showNotification).toHaveBeenCalledExactlyOnceWith(payload.title, {
    body: payload.body,
    icon: "/icons/icon-192x192.png",
    data: { notificationId: payload.notificationId },
  });
  await worker.tap(payload.notificationId);
  expect(worker.openWindow).toHaveBeenCalledExactlyOnceWith("https://example.org/transactions");
  expect(await worker.history()).toEqual([
    expect.objectContaining({ id: payload.notificationId, openedAt: expect.any(Number) }),
  ]);
});

it("displays immediately and opens transactions even when local storage fails", async () => {
  const database = new IDBFactory();
  vi.spyOn(database, "open").mockImplementation(() => {
    throw new Error("Storage disabled");
  });
  const worker = createWorker(database);
  const task = worker.push(payload);
  expect(worker.showNotification).toHaveBeenCalledOnce();
  await task;
  await worker.tap(payload.notificationId);
  expect(worker.openWindow).toHaveBeenCalledOnce();
});

it("keeps the newest 100 pushes when multiple events arrive together", async () => {
  const worker = createWorker();
  await worker.push(payload);
  const ids = Array.from({ length: 100 }, () => crypto.randomUUID());
  await Promise.all(ids.map((notificationId) => worker.push({ ...payload, notificationId })));
  const entries = await worker.history();
  expect(entries).toHaveLength(100);
  expect(new Set(entries.map((item) => item.id))).toEqual(new Set(ids));
  expect(entries.every((item) => item.status === "accepted")).toBe(true);
});

it.each(["declarative", "legacy"])(
  "displays a %s mode B push immediately and skips all history on receipt and click",
  async (format) => {
    const indexedDB = new IDBFactory();
    const open = vi.spyOn(indexedDB, "open");
    const worker = createWorker(indexedDB);
    const data = { notificationId: payload.notificationId, skipNotificationHistory: true };
    const received =
      format === "declarative"
        ? worker.dispatch("push", { data: null, notification: { ...payload, data } })
        : worker.push({ ...payload, ...data });
    expect(worker.showNotification).toHaveBeenCalledExactlyOnceWith(
      payload.title,
      expect.objectContaining({ data })
    );
    await received;
    await worker.dispatch("notificationclick", { notification: { close: vi.fn(), data } });
    expect(worker.openWindow).toHaveBeenCalledExactlyOnceWith("https://example.org/transactions");
    expect(open).not.toHaveBeenCalled();
  }
);

it("handles a push with null data and no proposed notification", async () => {
  const worker = createWorker();
  await worker.dispatch("push", { data: null });
  expect(worker.showNotification).not.toHaveBeenCalled();
  expect(await worker.history()).toEqual([expect.objectContaining({ status: "invalid" })]);
});
