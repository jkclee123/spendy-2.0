// The worker owns the log so a push can be recorded with every app window closed.
// Read, modify and trim in one transaction, including concurrent pushes and taps.
function notificationHistory(update) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("spendy-notification-history", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("history");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction("history", update ? "readwrite" : "readonly");
      db.close();
      const store = transaction.objectStore("history");
      const read = store.get("recent");
      let entries;
      read.onsuccess = () => {
        entries = read.result ?? [];
        if (update) {
          update(entries);
          entries = entries.slice(0, 100);
          store.put(entries, "recent");
        }
      };
      transaction.oncomplete = () => resolve(entries);
      transaction.onabort = () => reject(transaction.error);
    };
  });
}

async function notifyHistoryChanged() {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of windows) client.postMessage({ type: "notification-history-changed" });
}

async function recordNotification(update) {
  try {
    await notificationHistory(update);
    await notifyHistoryChanged();
  } catch {
    // Storage failures must not interfere with displaying or opening a notification.
  }
}

self.addEventListener("message", (event) => {
  const type = event.data?.type;
  if (type !== "notification-history-read" && type !== "notification-history-clear") return;
  const port = event.ports[0];
  const clear = type === "notification-history-clear";
  event.waitUntil(
    notificationHistory(clear ? (entries) => entries.splice(0) : undefined).then(
      (entries) => {
        port?.postMessage({ entries });
        if (clear) return notifyHistoryChanged();
      },
      () => port?.postMessage({ error: true })
    )
  );
});

function updateNotification(id, changes) {
  return recordNotification((entries) => {
    const entry = entries.find((item) => item.id === id);
    // A late tap or display result must not restore cleared or evicted history.
    if (entry) Object.assign(entry, changes);
  });
}

async function handlePush(event) {
  const receivedAt = Date.now();
  const proposed = event.notification;
  let payload = proposed;
  if (!proposed) {
    try {
      payload = event.data?.json();
    } catch {
      // Treat non-JSON and missing fields as invalid without logging the payload.
    }
  }
  const skipHistory =
    (proposed ? proposed.data?.skipNotificationHistory : payload?.skipNotificationHistory) === true;
  const remoteId = proposed ? proposed.data?.notificationId : payload?.notificationId;
  const id =
    typeof remoteId === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(remoteId)
      ? remoteId
      : crypto.randomUUID();
  if (typeof payload?.title !== "string" || typeof payload?.body !== "string") {
    if (!skipHistory) {
      await recordNotification((entries) => entries.unshift({ id, receivedAt, status: "invalid" }));
    }
    return;
  }

  const received = skipHistory
    ? undefined
    : recordNotification((entries) => entries.unshift({ id, receivedAt, status: "received" }));
  // Request display immediately, even if IndexedDB is slow or unavailable.
  let result;
  try {
    const options = {
      body: payload.body,
      icon: "/icons/icon-192x192.png",
      data: skipHistory
        ? { notificationId: id, skipNotificationHistory: true }
        : { notificationId: id },
    };
    // WebKit requires a navigation URL when replacing a declarative notification.
    if (proposed) options.navigate = new URL("/transactions", self.location.origin).href;
    await self.registration.showNotification(payload.title, options);
    result = { status: "accepted", displayAt: Date.now() };
  } catch (error) {
    const knownErrors = [
      "TypeError",
      "NotAllowedError",
      "InvalidStateError",
      "AbortError",
      "DataCloneError",
      "SecurityError",
      "NetworkError",
    ];
    const code = knownErrors.includes(error?.name) ? error.name : "Error";
    result = { status: "failed", displayAt: Date.now(), error: code };
  }
  if (!skipHistory) {
    await received;
    await updateNotification(id, result);
  }
}

self.addEventListener("push", (event) => {
  event.waitUntil(handlePush(event));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const id = event.notification.data?.notificationId;
  if (id && event.notification.data?.skipNotificationHistory !== true) {
    event.waitUntil(updateNotification(id, { openedAt: Date.now() }));
  }
  const target = new URL("/transactions", self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const transactions = windows.find((client) => client.url === target);
      return transactions ? transactions.focus() : self.clients.openWindow(target);
    })
  );
});
