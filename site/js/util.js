// Small helpers shared by every screen.

// The app's name: header, window title, home-screen label (strings.xml) and media info.
export const APP_NAME = "ADCS Academy";

export const $ = (id) => document.getElementById(id);

export const fmt = (s) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`;
};
export const mb = (b) => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`;
export const modNo = (id) => +String(id).slice(1, 3);        // "m03.L2" -> 3
// The introduction (m00) and the hardware videos (h01) belong to no module: they have their own short and long name.
const isIntro = (id) => String(id).startsWith("m00");
export const isModule = (id) => String(id)[0] === "m" && !isIntro(id);
export const groupTag = (id) => (isModule(id) ? `M${modNo(id)}` : isIntro(id) ? "Intro" : "HW");
export const groupName = (id, title = "") => (isModule(id) ? `Module ${modNo(id)}${title && `: ${title}`}` : title || (isIntro(id) ? "Introduction" : "Hardware project"));

// el("div", {class: "x", onclick: f}, child, [children], "text")
export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") e.className = v;
    else if (k === "html") e.innerHTML = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k);
  return e;
}

// A thin progress bar (0..1). Screen readers hear it as a progress bar with its percent.
export function bar(frac, label = "Progress") {
  const pc = Math.round(Math.min(1, Math.max(0, frac)) * 100);
  return el("div", { class: "bar-prog", role: "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pc },
    el("i", { style: `width:${(Math.min(1, Math.max(0, frac)) * 100).toFixed(1)}%` }));
}

// Text only for screen readers (e.g. "done" next to a ✓).
// A short local date and time, e.g. "Dec 17, 14:05".
export const clock = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export const srOnly = (text) => el("span", { class: "vh" }, text);

// Local calendar date as YYYY-MM-DD (the course's progress files use local dates).
export function today(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  return today(new Date(y, m - 1, d + n));
}

export async function getJSON(url) {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

// Keep a new result (e.g. drill feedback) and the buttons below it in view while the page
// settles (UX audit AUX-08): the buttons are scrolled into view, but never so far that the top
// of the result goes under the top bar. The learner often taps Check or Skip with the keyboard
// open; a scroll made for that small screen left the result under the top bar once the
// keyboard closed. So both are placed again on each resize for `ms`, until the learner
// touches, scrolls with a wheel or types.
export function keepInView(top, bottom, ms) {
  const stickyTop = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sticky-top")) || 0;
  const place = () => {
    if (!top.isConnected) return;
    bottom.scrollIntoView({ block: "nearest" });
    if (top.getBoundingClientRect().top < stickyTop() - 1) top.scrollIntoView({ block: "start" });
  };
  const opts = { capture: true, passive: true };
  const inputs = ["touchstart", "pointerdown", "wheel", "keydown"];
  let timer = null;
  const grown = new ResizeObserver(place);   // the page itself changes height: a figure or a font arrives late
  const stop = () => {
    clearTimeout(timer);
    grown.disconnect();
    removeEventListener("resize", place);
    window.visualViewport?.removeEventListener("resize", place);
    for (const t of inputs) removeEventListener(t, stop, opts);
  };
  place();
  grown.observe(document.body);
  addEventListener("resize", place);
  window.visualViewport?.addEventListener("resize", place);
  for (const t of inputs) addEventListener(t, stop, opts);
  timer = setTimeout(stop, ms);
  return stop;
}
