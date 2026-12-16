// Wasla app: lets phones install the site as an app. It does not store pages, so updates show at once.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
