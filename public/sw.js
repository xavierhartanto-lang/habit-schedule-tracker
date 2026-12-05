/*
 * Whitespace service worker: phone notifications and the Android share
 * menu. No offline caching, so the app always shows fresh data.
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Whitespace";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/badge-96.png",
      tag: data.tag || "whitespace",
      renotify: false,
      data: { url: typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus();
          if ("navigate" in client) await client.navigate(url).catch(() => undefined);
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});

/*
 * Share to Whitespace (manifest share_target). Android posts the shared
 * photo or text here; we keep it for one page load in a private cache and
 * open Snap to plan, which reads it and clears it.
 */
const SHARE_CACHE = "ws-share";
const SHARE_PATH = "/api/capture/share";

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.origin !== self.location.origin || url.pathname !== SHARE_PATH) return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const cache = await caches.open(SHARE_CACHE);
        await cache.delete("/shared/file");
        await cache.delete("/shared/text");
        const file = form.getAll("file").find((f) => f && typeof f === "object" && f.size > 0);
        if (file) {
          await cache.put(
            "/shared/file",
            new Response(file, { headers: { "content-type": file.type || "application/octet-stream" } }),
          );
        }
        const text = ["title", "text", "url"]
          .map((k) => form.get(k))
          .filter((v) => typeof v === "string" && v.trim())
          .map((v) => v.trim());
        const unique = [...new Set(text)].join("\n").slice(0, 2000);
        if (unique) await cache.put("/shared/text", new Response(unique));
        return Response.redirect("/capture?shared=1", 303);
      } catch {
        return Response.redirect("/capture", 303);
      }
    })(),
  );
});
