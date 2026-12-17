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
