"use strict";
// gnclab lectures: a static phone app (PWA). Data: lectures.json, built by tools/build_catalog.py.
// Watch progress stays on the device (localStorage). Saved lectures live in the Cache API.

const VIDEO_CACHE = "gnclab-video-v1";
const PROGRESS_KEY = "gnclab:progress";
const $ = (id) => document.getElementById(id);
// In the Android app every lecture is already inside the app: no service worker, no "Save offline".
const NATIVE = navigator.userAgent.includes("gnclab-android");

let catalog = { modules: [] };
let flat = [];            // all published lectures in course order
let current = null;       // lecture shown in the player
let blobUrl = null;

// ---------- small helpers ----------
const fmt = (s) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`;
};
const mb = (b) => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`;
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k);
  return e;
};

const progress = {
  all() { try { return JSON.parse(localStorage.getItem(PROGRESS_KEY)) || {}; } catch { return {}; } },
  get(id) { return this.all()[id] || {}; },
  set(id, patch) {
    const all = this.all();
    all[id] = { ...all[id], ...patch, t: Date.now() };
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(all));
  },
};

async function isSaved(lec) {
  if (NATIVE || !("caches" in window)) return false;
  const c = await caches.open(VIDEO_CACHE);
  return !!(await c.match(lec.video));
}

// ---------- list view ----------
function lectureRow(lec, { showModule = false } = {}) {
  const p = progress.get(lec.id);
  const frac = p.done ? 1 : Math.min(1, (p.pos || 0) / (lec.duration || 1));
  const sub = [fmt(lec.duration), showModule ? `Module ${+lec.module.slice(1)}` : null].filter(Boolean).join(" · ");
  const row = el("button", { class: "lecture", onclick: () => go(lec.id) },
    el("img", { src: lec.poster, alt: "", loading: "lazy", width: 112, height: 63 }),
    el("span", { class: "info" },
      el("div", { class: "t" }, `${lec.n}. ${lec.title} `, p.done ? el("span", { class: "tick", title: "watched" }, "✓") : null),
      el("div", { class: "s" }, sub, el("span", { class: "saved", "data-id": lec.id })),
      frac > 0 && !p.done ? el("div", { class: "bar-prog" }, el("i", { style: `width:${(frac * 100).toFixed(1)}%` })) : null));
  isSaved(lec).then((s) => { if (s) row.querySelector(".saved").textContent = " · saved"; });
  return row;
}

function renderList() {
  const box = $("modules");
  box.replaceChildren();
  const all = progress.all();
  const open = new Set(JSON.parse(localStorage.getItem("gnclab:open") || "[]"));
  for (const mod of catalog.modules) {
    const done = mod.lectures.filter((l) => all[l.id]?.done).length;
    const count = mod.lectures.length
      ? `${done}/${mod.lectures.length} watched${mod.lectures.length < mod.lessons ? ` · ${mod.lessons - mod.lectures.length} to come` : ""}`
      : "coming soon";
    const d = el("details", { class: "module", open: open.has(mod.id) },
      el("summary", {}, el("span", { class: "m-no" }, `M${+mod.id.slice(1)}`),
        el("span", { class: "m-title" }, mod.title), el("span", { class: "m-count" }, count)),
      mod.lectures.map((l) => lectureRow(l)));
    d.addEventListener("toggle", () => {
      d.open ? open.add(mod.id) : open.delete(mod.id);
      localStorage.setItem("gnclab:open", JSON.stringify([...open]));
    });
    box.append(d);
  }
  const total = flat.reduce((a, l) => a + l.duration, 0);
  const watched = flat.filter((l) => all[l.id]?.done).length;
  $("summary").textContent = flat.length
    ? `${flat.length} lectures · ${fmt(total)} total · ${watched} watched`
    : "";
  $("empty").hidden = flat.length > 0;

  // "Continue": the most recent lecture that is started but not finished, else the first unwatched one.
  const started = flat.filter((l) => all[l.id]?.pos > 5 && !all[l.id]?.done).sort((a, b) => all[b.id].t - all[a.id].t);
  const next = started[0] || flat.find((l) => !all[l.id]?.done);
  const c = $("continue");
  c.replaceChildren();
  if (next) c.append(el("h2", {}, started[0] ? "Continue" : "Up next"), lectureRow(next, { showModule: true }));
  c.hidden = !next;
}

// ---------- player view ----------
async function openLecture(lec) {
  current = lec;
  const v = $("video");
  const p = progress.get(lec.id);
  document.title = `${lec.title} · gnclab`;
  $("heading").textContent = `M${+lec.module.slice(1)} · L${lec.n}`;
  $("p-module").textContent = `Module ${+lec.module.slice(1)}: ${lec.moduleTitle}`;
  $("p-title").textContent = lec.title;
  $("p-meta").textContent = `${fmt(lec.duration)} · ${mb(lec.size_bytes)}`;

  if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; }
  v.replaceChildren(el("track", { kind: "subtitles", src: lec.subtitles, srclang: "en", label: "English" }));
  v.poster = lec.poster;
  let src = lec.video;
  if (!NATIVE && "caches" in window) {
    const hit = await (await caches.open(VIDEO_CACHE)).match(lec.video);
    if (hit) { blobUrl = URL.createObjectURL(await hit.blob()); src = blobUrl; }
  }
  v.src = src;
  v.playbackRate = +$("speed").value;
  v.addEventListener("loadedmetadata", () => {
    if (p.pos && !p.done && p.pos < (v.duration || lec.duration) - 10) v.currentTime = p.pos;
    v.playbackRate = +$("speed").value;
  }, { once: true });

  const ol = $("p-chapters");
  ol.replaceChildren(...lec.chapters.map((ch) => el("li", {},
    el("button", { "data-start": ch.start, onclick: () => { v.currentTime = ch.start; v.play(); } },
      el("span", { class: "ts" }, fmt(ch.start)), el("span", {}, ch.title)))));
  $("p-sources").replaceChildren(...lec.sources.map((s) => el("li", {}, s.cite, " ",
    el("a", { href: "#", class: "muted", onclick: (e) => { e.preventDefault(); v.currentTime = s.time; } }, `(${fmt(s.time)})`))));
  $("p-sources-box").hidden = !lec.sources.length;

  const i = flat.indexOf(lec);
  const nxt = flat[i + 1];
  $("p-next").hidden = !nxt;
  $("p-next").onclick = () => nxt && go(nxt.id);
  updateButtons();

  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: lec.title, artist: "gnclab", album: `Module ${+lec.module.slice(1)}: ${lec.moduleTitle}`,
      artwork: [{ src: lec.poster, sizes: "640x360", type: "image/jpeg" }],
    });
  }
}

async function updateButtons() {
  if (!current) return;
  const p = progress.get(current.id);
  const done = $("p-done");
  done.textContent = p.done ? "✓ Watched" : "Mark as watched";
  done.classList.toggle("on", !!p.done);
  const off = $("p-offline");
  if (NATIVE || !("caches" in window)) { off.hidden = true; return; }
  const saved = await isSaved(current);
  off.textContent = saved ? "✓ Saved offline · remove" : `Save offline (${mb(current.size_bytes)})`;
  off.classList.toggle("on", saved);
  off.disabled = false;
}

async function toggleOffline() {
  const lec = current, off = $("p-offline");
  const c = await caches.open(VIDEO_CACHE);
  if (await c.match(lec.video)) {
    await Promise.all([lec.video, lec.subtitles, lec.poster].map((u) => c.delete(u)));
  } else {
    off.disabled = true;
    try {
      navigator.storage?.persist?.();
      const res = await fetch(lec.video, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      // Read the stream to show progress, then store one complete response.
      const total = +res.headers.get("content-length") || lec.size_bytes;
      const reader = res.body.getReader();
      const parts = []; let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); got += value.length;
        off.textContent = `Saving… ${Math.round((100 * got) / total)} %`;
      }
      await c.put(lec.video, new Response(new Blob(parts, { type: "video/mp4" }),
        { headers: { "Content-Type": "video/mp4", "Content-Length": String(got) } }));
      await Promise.all([lec.subtitles, lec.poster].map((u) => c.add(u).catch(() => {})));
    } catch (e) {
      off.textContent = "Save failed: no network or no space";
      off.disabled = false;
      return;
    }
  }
  updateButtons();
  showStorage();
}

// ---------- routing ----------
let navigated = false;   // true once the app itself changed the hash, so "back" stays inside the app
function go(id) { navigated = true; location.hash = id ? `#${id}` : ""; }

function route() {
  const id = decodeURIComponent(location.hash.slice(1));
  const lec = flat.find((l) => l.id === id);
  const v = $("video");
  if (lec) {
    $("list-view").hidden = true; $("player-view").hidden = false; $("back").hidden = false;
    window.scrollTo(0, 0);
    openLecture(lec);
  } else {
    if (!v.paused) v.pause();
    savePos();
    current = null;
    v.removeAttribute("src"); v.load();
    if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; }
    document.title = "gnclab lectures";
    $("heading").textContent = "gnclab lectures";
    $("list-view").hidden = false; $("player-view").hidden = true; $("back").hidden = true;
    renderList();
  }
}

function savePos() {
  const v = $("video");
  if (!current || !v.currentTime) return;
  const dur = v.duration || current.duration;
  const patch = { pos: Math.floor(v.currentTime) };
  if (v.currentTime > 0.9 * dur) patch.done = true;
  progress.set(current.id, patch);
}

async function showStorage() {
  if (NATIVE || !navigator.storage?.estimate) return;
  const { usage } = await navigator.storage.estimate();
  $("storage").textContent = usage > 5e6 ? `Saved on this device: ${mb(usage)}.` : "";
}

// ---------- start ----------
async function loadCatalog() {
  const res = await fetch("lectures.json", { cache: "no-cache" });
  catalog = await res.json();
  flat = [];
  for (const mod of catalog.modules) {
    for (const l of mod.lectures) { l.module = mod.id; l.moduleTitle = mod.title; flat.push(l); }
  }
}

function setupEvents() {
  const v = $("video");
  let last = 0;
  v.addEventListener("timeupdate", () => {
    if (Date.now() - last > 5000) { last = Date.now(); savePos(); }
    if (!current) return;
    const t = v.currentTime;
    let now = -1;
    current.chapters.forEach((ch, i) => { if (ch.start <= t + 0.5) now = i; });
    [...$("p-chapters").children].forEach((li, i) => li.classList.toggle("now", i === now));
  });
  v.addEventListener("pause", savePos);
  v.addEventListener("ended", () => { savePos(); progress.set(current.id, { done: true }); updateButtons(); });
  $("speed").addEventListener("change", () => { v.playbackRate = +$("speed").value; localStorage.setItem("gnclab:speed", $("speed").value); });
  $("speed").value = localStorage.getItem("gnclab:speed") || "1";
  $("p-done").addEventListener("click", () => {
    const p = progress.get(current.id);
    progress.set(current.id, { done: !p.done, pos: p.done ? 0 : p.pos });
    updateButtons();
  });
  $("p-offline").addEventListener("click", toggleOffline);
  $("back").addEventListener("click", () => (navigated ? history.back() : go("")));
  window.addEventListener("hashchange", route);
  window.addEventListener("pagehide", savePos);
  document.addEventListener("visibilitychange", () => document.hidden && savePos());
  const net = () => { $("net").hidden = navigator.onLine; };
  window.addEventListener("online", net); window.addEventListener("offline", net); net();
}

(async () => {
  setupEvents();
  if (!NATIVE && "serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  try { await loadCatalog(); } catch { $("empty").hidden = false; $("empty").textContent = "Cannot load the lecture list. Check the network."; return; }
  route();
  showStorage();
})();
