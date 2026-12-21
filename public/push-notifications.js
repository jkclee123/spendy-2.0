self.addEventListener("activate", () => {
  try {
    // A deletion can be blocked by an old tab. Keep activation independent of it.
    indexedDB.deleteDatabase("spendy-notification-history");
  } catch {
    // IndexedDB may be unavailable.
  }
});

async function handlePush(event) {
  const proposed = event.notification;
  let payload = proposed;
  if (!proposed) {
    try {
      payload = event.data?.json();
    } catch {
      return;
    }
  }
  if (typeof payload?.title !== "string" || typeof payload?.body !== "string") return;

  const options = { body: payload.body, icon: "/icons/icon-192x192.png" };
  // WebKit requires a navigation URL when replacing a declarative notification.
  if (proposed) options.navigate = new URL("/transactions", self.location.origin).href;
  try {
    await self.registration.showNotification(payload.title, options);
  } catch {
    // The browser may reject a display request.
  }
}

self.addEventListener("push", (event) => {
  event.waitUntil(handlePush(event));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL("/transactions", self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const transactions = windows.find((client) => client.url === target);
      return transactions ? transactions.focus() : self.clients.openWindow(target);
    })
  );
});
