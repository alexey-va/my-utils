self.addEventListener("push", event => {
  let payment;
  try {
    payment = event.data?.json();
  } catch {
    // A user-visible notification is required even if the payload is unreadable.
  }
  const title = typeof payment?.title === "string" && payment.title ? payment.title : "My Utils";
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof payment?.body === "string" ? payment.body : "Откройте раздел «Бизнес».",
    tag: typeof payment?.tag === "string" ? payment.tag : undefined,
    icon: "/icon-192.png",
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(openBusiness());
});

async function openBusiness() {
  const url = new URL("/business", self.location.origin).href;
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const business = windows.find(client => client.url === url);
  if (business) {
    try { return await business.focus(); } catch { /* The window may have closed. */ }
  }
  return self.clients.openWindow(url);
}
