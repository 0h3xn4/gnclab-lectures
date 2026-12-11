"use strict";
// Service worker: the app works offline. Videos are NOT handled here: the page
// plays saved videos from the Cache API itself, and streams the others directly.
const SHELL = "gnclab-shell-v1";
const RUNTIME = "gnclab-runtime-v1";
const VIDEO = "gnclab-video-v1";
const FILES = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    await (await caches.open(SHELL)).addAll(FILES.map((f) => new Request(f, { cache: "reload" })));
    // The first page load happens before this worker controls it: store the catalogue now too.
    await (await caches.open(RUNTIME)).add(new Request("lectures.json", { cache: "reload" })).catch(() => {});
  })());
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (![SHELL, RUNTIME, VIDEO].includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.endsWith(".mp4")) return;
  if (url.pathname.endsWith("/lectures.json") || e.request.mode === "navigate" || /\.(js|css|html)$/.test(url.pathname)) {
    // Network first, so updates show at once; the cache is the offline fallback.
    e.respondWith((async () => {
      try {
        const res = await fetch(e.request, { cache: "no-cache" });
        if (res.ok) (await caches.open(e.request.mode === "navigate" ? SHELL : RUNTIME)).put(e.request.mode === "navigate" ? "./" : e.request, res.clone());
        return res;
      } catch {
        return (await caches.match(e.request, { ignoreSearch: true })) ||
               (e.request.mode === "navigate" ? caches.match("./") : Response.error());
      }
    })());
    return;
  }
  // Posters, subtitles, icons: cache first.
  e.respondWith((async () => {
    const hit = await caches.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok && /\.(jpg|vtt|png|svg|webmanifest)$/.test(url.pathname)) (await caches.open(RUNTIME)).put(e.request, res.clone());
    return res;
  })());
});
