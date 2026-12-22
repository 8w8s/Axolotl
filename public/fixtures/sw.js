self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.endsWith("/fixtures/sw-probe.txt")) {
    event.respondWith(new Response("sw-ok", { headers: { "Content-Type": "text/plain" } }));
  }
});
