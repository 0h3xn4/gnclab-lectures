// Lectures tab: the list of video lectures and the player.
import { ctx, go, screen } from "./app.js";
import { el, bar, srOnly, fmt, mb, groupTag, groupName, APP_NAME } from "./util.js";
import { put, watch } from "./store.js";
import { TIMING } from "./theme.js";
import { errorBox } from "./errors.js";

const SUBS_KEY = "adcs-academy:subtitles";

// Extra parts under the player, added by other screens: (lecture, video) => node | null
// (practice.js: the quick check after the lecture).
export const playerExtras = [];

const hours = (s) => `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;

// The modules that the learner left open in the list.
function openModules() {
  try { const v = JSON.parse(localStorage.getItem("adcs-academy:open")); return Array.isArray(v) ? v : []; } catch { return []; }
}

function lectureRow(lec, { showModule = false } = {}) {
  const p = watch.get(lec.id);
  const frac = p.done ? 1 : Math.min(1, (p.pos || 0) / (lec.duration || 1));
  const sub = [fmt(lec.duration), showModule ? groupName(lec.module) : null].filter(Boolean).join(" · ");
  return el("button", { class: "lecture", onclick: () => go(`watch/${lec.id}`) },
    el("img", { src: lec.poster, alt: "", loading: "lazy", width: 112, height: 63 }),
    el("span", { class: "info" },
      el("div", { class: "t" }, `${lec.n}. ${lec.title} `, p.done ? el("span", { class: "tick", title: "watched", "aria-hidden": "true" }, "✓") : null, p.done ? srOnly("(watched)") : null),
      el("div", { class: "s" }, sub),
      frac > 0 && !p.done ? bar(frac, "Watched so far") : null));
}

export function list() {
  const v = screen({ title: "Lectures" });
  const all = watch.all();
  const flat = ctx.lectures;
  if (!flat.length) { v.append(el("p", { class: "pad muted" }, "No lectures are in this build.")); return; }
  const wrap = el("div", { class: "pad" });
  // "Continue": the most recent lecture that is started but not finished, else the first unwatched one.
  const started = flat.filter((l) => all[l.id]?.pos > 5 && !all[l.id]?.done).sort((a, b) => all[b.id].t - all[a.id].t);
  const next = started[0] || flat.find((l) => !all[l.id]?.done);
  if (next) wrap.append(el("section", { id: "continue" }, el("h2", { class: "kicker" }, started[0] ? "Continue" : "Up next"), lectureRow(next, { showModule: true })));
  const total = flat.reduce((a, l) => a + l.duration, 0);
  const watched = flat.filter((l) => all[l.id]?.done).length;
  wrap.append(el("p", { id: "summary", class: "muted" }, `${flat.length} lectures · ${hours(total)} · ${watched} watched`));
  const open = new Set(openModules());
  for (const mod of ctx.catalog.modules) {
    const done = mod.lectures.filter((l) => all[l.id]?.done).length;
    const count = mod.lectures.length
      ? `${done}/${mod.lectures.length} watched${mod.lectures.length < mod.lessons ? ` · ${mod.lessons - mod.lectures.length} to come` : ""}`
      : "coming soon";
    const d = el("details", { class: "module", open: open.has(mod.id) },
      el("summary", {}, el("span", { class: "m-no" }, groupTag(mod.id)),
        el("span", { class: "m-title" }, mod.title), el("span", { class: "m-count" }, count)),
      mod.lectures.map((l) => lectureRow(l)));
    d.addEventListener("toggle", () => {
      d.open ? open.add(mod.id) : open.delete(mod.id);
      put("adcs-academy:open", JSON.stringify([...open]));
    });
    wrap.append(d);
  }
  wrap.append(el("p", { class: "foot muted small" }, "Voice: Chatterbox Turbo (MIT)."));
  v.append(wrap);
}

export function player(id) {
  const lec = ctx.lectureById.get(id);
  if (!lec) return go("lectures");
  const v = screen({ title: `${groupTag(lec.module)} · L${lec.n}`, back: "lectures" });
  const p = watch.get(id);
  const video = el("video", { id: "video", controls: true, playsinline: true, preload: "metadata", poster: lec.poster },
    el("track", { kind: "subtitles", src: lec.subtitles, srclang: "en", label: "English" }));
  const speed = el("select", { id: "speed" }, ["0.75", "1", "1.25", "1.5", "1.75", "2"].map((s) => el("option", {}, s)));
  speed.value = localStorage.getItem("adcs-academy:speed") || "1";
  const doneBtn = el("button", { id: "p-done", class: "btn" });
  const chapters = el("ol", { id: "p-chapters", class: "chapters" }, lec.chapters.map((ch) => el("li", {},
    el("button", { "data-start": ch.start, onclick: () => { video.currentTime = ch.start; video.play().catch(() => {}); } },
      el("span", { class: "ts" }, fmt(ch.start)), el("span", {}, ch.title)))));
  const i = ctx.lectures.indexOf(lec);
  const nxt = ctx.lectures[i + 1];
  const hasLesson = ctx.lessonById.has(id);

  v.append(el("div", { class: "video-wrap" }, video),
    el("div", { class: "pad" },
      el("p", { class: "muted small" }, groupName(lec.module, lec.moduleTitle)),
      el("h2", { id: "p-title" }, lec.title),
      el("div", { class: "row" }, el("span", { class: "muted small" }, `${fmt(lec.duration)} · ${mb(lec.size_bytes)}`),
        el("span", { class: "grow" }), el("label", { class: "small" }, "Speed ", speed)),
      el("div", { class: "row buttons" }, doneBtn,
        hasLesson ? el("button", { class: "btn", onclick: () => go(id) }, "Open the lesson") : null,
        nxt ? el("button", { id: "p-next", class: "btn primary", onclick: () => go(`watch/${nxt.id}`) }, "Next lecture ›") : null),
      ...playerExtras.map((f) => f(lec, video)).filter(Boolean),
      el("h3", {}, "Chapters"), chapters,
      lec.sources.length ? el("details", { class: "sources-box" }, el("summary", {}, "Sources"),
        el("ul", { class: "sources small" }, lec.sources.map((s) => el("li", {}, s.cite, " ",
          el("a", { href: "#", class: "muted", onclick: (e) => { e.preventDefault(); video.currentTime = s.time; } }, `(${fmt(s.time)})`))))) : null));

  const paint = () => {
    const d = !!watch.get(id).done;
    doneBtn.textContent = d ? "✓ Watched" : "Mark as watched";
    doneBtn.classList.toggle("on", d);
  };
  paint();
  let unmarked = false;       // the learner took the mark away: the end of the video does not set it again
  const savePos = () => {
    if (!video.currentTime) return;
    const dur = video.duration || lec.duration;
    const patch = { pos: Math.floor(video.currentTime) };
    if (video.currentTime > 0.9 * dur && !unmarked) patch.done = true;
    watch.set(id, patch);
    paint();
  };
  doneBtn.onclick = () => { const q = watch.get(id); unmarked = !!q.done; watch.set(id, { done: !q.done, pos: q.done ? 0 : q.pos }); paint(); };
  video.playbackRate = +speed.value;
  speed.onchange = () => { video.playbackRate = +speed.value; put("adcs-academy:speed", speed.value); };
  video.addEventListener("loadedmetadata", () => {
    if (p.pos && !p.done && p.pos < (video.duration || lec.duration) - 10) video.currentTime = p.pos;
    video.playbackRate = +speed.value;
  }, { once: true });
  video.src = lec.video;
  let last = 0;
  video.addEventListener("timeupdate", () => {
    if (Date.now() - last > TIMING.watchSaveEvery) { last = Date.now(); savePos(); }
    const t = video.currentTime;
    let now = -1;
    lec.chapters.forEach((ch, k) => { if (ch.start <= t + 0.5) now = k; });
    [...chapters.children].forEach((li, k) => li.classList.toggle("now", k === now));
  });
  video.addEventListener("pause", savePos);
  video.addEventListener("ended", savePos);
  // subtitles: on or off as in the last lecture
  const subs = video.textTracks[0];
  if (localStorage.getItem(SUBS_KEY) === "on") subs.mode = "showing";
  video.textTracks.addEventListener("change", () => put(SUBS_KEY, subs.mode === "showing" ? "on" : "off"));
  video.addEventListener("error", () => {
    if (!video.getAttribute("src") || v.querySelector(".video-error")) return;
    v.querySelector(".video-wrap").after(el("div", { class: "pad video-error" }, errorBox({ what: "The video could not be played.", error: video.error,
      cause: "The phone could not read or decode the video file.", next: "Try again. If it happens again, close the app and open it again.", retry: () => player(id) })));
  });
  const onHide = () => document.hidden && savePos();
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", savePos);
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: lec.title, artist: APP_NAME, album: groupName(lec.module, lec.moduleTitle),
      artwork: [{ src: lec.poster, sizes: "640x360", type: "image/jpeg" }],
    });
  }
  ctx.cleanup = () => {
    if (!video.paused) video.pause();
    savePos();
    video.removeAttribute("src"); video.load();
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", savePos);
  };
}
