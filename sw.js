// Service worker OSIS: menerima notifikasi push walaupun browser/tab sudah ditutup.
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data.json(); } catch (x) {}
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (cl) {
    cl.forEach(function (c) { c.postMessage({ t: "push" }); });
    if (cl.some(function (c) { return c.visibilityState === "visible"; })) return;
    return self.registration.showNotification(d.title || "Ada balasan dari admin OSIS", {
      body: d.body || "",
      tag: d.tag || "osis",
      renotify: true,
      vibrate: [200, 100, 200],
      data: { url: d.url || "/#aduan" }
    });
  }));
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var u = (e.notification.data && e.notification.data.url) || "/#aduan";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (cl) {
    for (var i = 0; i < cl.length; i++) { if ("focus" in cl[i]) return cl[i].focus(); }
    return self.clients.openWindow(u);
  }));
});
