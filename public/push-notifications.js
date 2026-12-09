self.addEventListener("push", (event) => {
  if (!event.data) return;

  const { title, body } = event.data.json();
  if (typeof title !== "string" || typeof body !== "string") return;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icons/icon-192x192.png",
    })
  );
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
