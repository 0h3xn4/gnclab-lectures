// ADCS Academy app: router and shared data. Screens live in learn.js, lectures.js and progress.js.
// Data: course/course.json (built from the course repository by tools/build_course.py) and
// lectures.json (built from the rendered lectures by tools/build_catalog.py).
import { $, el, getJSON, APP_NAME } from "./util.js";
import * as learn from "./learn.js";
import * as lectures from "./lectures.js";
import * as progressView from "./progress.js";
import * as practice from "./practice.js";
import * as code from "./code.js";
import * as exam from "./exam.js";
import * as zoom from "./zoom.js";
import * as settings from "./settings.js";
import * as prefs from "./prefs.js";
import { dismissDialog } from "./dialog.js";
import { onFull } from "./store.js";
import { errorBox } from "./errors.js";

export const ctx = {
  course: { modules: [] },
  catalog: { modules: [] },
  lectures: [],          // all published lectures in course order
  lectureById: new Map(),
  lessonById: new Map(), // "m01.L3" -> {lesson, module}
  moduleById: new Map(),
  cleanup: null,         // set by the screen on show: called before the next screen
  firstScreen: true,     // true for the first screen after the app (re)started, and after Settings
  visit: 0,              // goes up with each screen: see here()
};

// A screen that waits for a file or for Python must not write into the screen that the learner
// opened meanwhile: const still = here(); await ...; if (!still()) return;
export function here() { const n = ctx.visit; return () => ctx.visit === n; }
let shown = null;         // the address of the screen on show

// Routes: [pattern, tab, handler]. Handlers get the match; an async one returns its promise.
const routes = [
  [/^(learn)?$/, "learn", () => learn.home()],
  [/^(m\d\d)$/, "learn", (m) => learn.module(m[1])],
  [/^(m\d\d\.L\d+)$/, "learn", (m) => learn.lesson(m[1])],
  [/^(m\d\d)\/project$/, "learn", (m) => learn.project(m[1])],
  [/^about\/(sources|disclaimer)$/, "learn", (m) => learn.about(m[1])],
  [/^lectures$/, "lectures", () => lectures.list()],
  [/^watch\/([mh]\d\d\.L\d+)$/, "lectures", (m) => lectures.player(m[1])],
  [/^progress$/, "progress", () => progressView.show()],
  [/^practice$/, "practice", () => practice.show()],
  [/^settings$/, null, () => settings.show()],
  [/^exams$/, "exams", () => exam.list()],
  [/^exam\/(m\d\d)$/, "exams", (m) => exam.exam(m[1])],
  [/^code\/(m\d\d)(?:\/(L\d+))?$/, "learn", (m) => code.editor(m[1], m[2])],
];

let navigated = false;    // true once the app changed the hash itself, so "back" stays in the app
export async function go(hash) {
  if (!(await mayLeave())) return;
  navigated = true;
  location.hash = hash ? `#${hash}` : "";
}

// ---------- leave guard ----------
// A screen with work that a screen change would lose (a running exam) asks first.
// guard.ask() resolves true to leave; guard.onLeave() runs before the screen changes.
// While a guard is on, an extra history entry with the same address catches the phone's
// Back button (popstate), so Back asks too instead of leaving.
let guard = null;
let ignorePop = 0;

function popOnce() {
  return new Promise((ok) => { ignorePop++; addEventListener("popstate", ok, { once: true }); history.back(); });
}

export function guardLeave(g) {
  guard = g;
  if (!history.state?.guard) history.pushState({ guard: true }, "");
}

// The work is done (or stopped): leave freely again, and drop the extra history entry.
export function releaseGuard() {
  if (!guard) return;
  guard = null;
  if (history.state?.guard) popOnce();
}

async function mayLeave() {
  if (!guard) return true;
  const g = guard;
  if (!(await g.ask())) return false;
  if (guard !== g) return true;
  guard = null;
  try { g.onLeave?.(); } catch (e) { console.warn(e); }
  if (history.state?.guard) await popOnce();
  return true;
}

addEventListener("popstate", async () => {
  if (ignorePop) { ignorePop--; return; }
  if (!guard || history.state?.guard) return;
  history.pushState({ guard: true }, "");          // stay here while the learner answers
  if (dismissDialog()) return;                     // Back with the question open: keep
  if (await mayLeave()) history.back();            // then Back for real
});

// Links (tab bar, links in the page) ask too while a guard is on.
document.addEventListener("click", async (e) => {
  if (!guard) return;
  const a = e.target.closest && e.target.closest('a[href^="#"]');
  if (!a) return;
  e.preventDefault();
  if (await mayLeave()) go(textOf(a.getAttribute("href").slice(1)));
}, true);

// Each screen calls this first: sets the header and the back target, returns the cleared view.
export function screen({ title, back = null }) {
  leave();
  ctx.visit++;
  $("heading").textContent = title;
  document.title = title === APP_NAME ? APP_NAME : `${title} · ${APP_NAME}`;
  const b = $("back");
  b.hidden = back == null;
  $("where").hidden = true;
  b.onclick = async () => {
    if (!(await mayLeave())) return;
    navigated && history.length > 1 ? history.back() : go(back);
  };
  const v = $("view");
  v.replaceChildren();
  window.scrollTo(0, 0);
  // the new screen's title gets the focus: TalkBack reads it, and Tab starts from the top
  $("heading").focus({ preventScroll: true });
  return v;
}

function leave() {
  const f = ctx.cleanup;
  ctx.cleanup = null;
  if (f) { try { f(); } catch (e) { console.warn(e); } }
}

const textOf = (hash) => { try { return decodeURIComponent(hash); } catch { return ""; } };

// A screen that fails must say so, not stay empty (an empty app has no way out).
function broken(e, hash) {
  console.error(e);
  const v = screen({ title: APP_NAME, back: hash ? "" : null });
  v.append(el("div", { class: "pad" }, errorBox({ what: "This screen could not be shown.", error: e,
    cause: "The app found something that it cannot read, for example in the saved progress.",
    next: "Try again. Your progress stays on the phone: you can save it to a file on the Progress tab.", retry: route })));
}

function route() {
  guard = null;   // the screen changed by a way that did not ask (it keeps what it saved)
  leave();
  const hash = textOf(location.hash.slice(1));
  ctx.firstScreen = shown === null || shown === "settings";
  shown = hash;
  $("gear").hidden = hash === "settings";
  prefs.keepAwake(hash);
  for (const [re, tab, fn] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    for (const a of document.querySelectorAll("#tabs a")) {
      a.classList.toggle("on", a.dataset.tab === tab);
      if (a.dataset.tab === tab) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    }
    const still = () => textOf(location.hash.slice(1)) === hash;
    try {
      Promise.resolve(fn(m)).catch((e) => { if (still()) broken(e, hash); });
      learn.tree(hash);
    } catch (e) { broken(e, hash); }
    return;
  }
  go("");
}

// Header and tab bar grow with large system text. Measure them for the sticky parts and
// the page padding, and let the tab bar drop the labels that do not fit (.compact).
function fitBars() {
  const bar = document.querySelector(".bar"), tabs = $("tabs"), css = document.documentElement.style;
  const fit = () => {
    // from 600 px wide the tabs are a rail on the left (style.css): it has room for every label
    const rail = matchMedia("(min-width: 600px)").matches;
    const labels = [...tabs.querySelectorAll("a:not([hidden]) .tl")];
    const over = labels.some((t) => t.scrollWidth > t.parentElement.clientWidth - 2);
    tabs.classList.toggle("compact", !rail && (over || innerHeight <= 480));
    const b = bar.getBoundingClientRect().height, t = rail ? 0 : tabs.getBoundingClientRect().height;
    css.setProperty("--bar-total", `${b}px`);
    css.setProperty("--tabs-total", `${t}px`);
    css.setProperty("--sticky-top", getComputedStyle(bar).position === "sticky" ? `${b}px` : "0px");
  };
  // The page scrolls under the header: the header takes a tint (style.css .bar.scrolled, M3 top app bar).
  const tint = () => bar.classList.toggle("scrolled", scrollY > 2);
  addEventListener("scroll", tint, { passive: true });
  addEventListener("hashchange", () => requestAnimationFrame(tint));
  const ro = new ResizeObserver(() => requestAnimationFrame(fit));
  ro.observe(bar); ro.observe(tabs);
  addEventListener("resize", fit);
  fit();
}

// Wide formulas, tables and text output scroll sideways. With a keyboard (tablet, Chromebook) a
// scroll area must take the focus, or its right part cannot be read (WCAG 2.1.1; found with axe-core).
function focusWide() {
  const view = $("view");
  let asked = false;
  const mark = () => {
    asked = false;
    for (const e of view.querySelectorAll("pre, table, .katex-display")) {
      if (e.scrollWidth > e.clientWidth + 1 && !e.querySelector("a, button, input, select")) {
        if (!e.hasAttribute("tabindex")) e.tabIndex = 0;
      }
    }
  };
  const ask = () => { if (!asked) { asked = true; requestAnimationFrame(mark); } };
  new MutationObserver(ask).observe(view, { childList: true, subtree: true });
  addEventListener("resize", ask);
  document.fonts?.addEventListener("loadingdone", ask);   // KaTeX fonts change the width of a formula
  view.addEventListener("toggle", ask, true);             // a part that opens (<details>)
}

// The phone refused to save (storage full): say so, once until the next screen that saves.
onFull(() => {
  if (document.querySelector(".storage-full")) return;
  const box = el("div", { class: "storage-full", role: "alert" },
    el("span", { class: "grow" }, el("strong", {}, "Not saved. "), "The storage for this app is full. Free some space on the phone, then go on. Save your progress to a file (Progress tab) to be safe."),
    el("button", { class: "btn", type: "button", onclick: () => box.remove() }, "OK"));
  document.body.append(box);
});

async function loadData() {
  const [course, catalog] = await Promise.all([
    getJSON("course/course.json").catch(() => ({ modules: [] })),
    getJSON("lectures.json").catch(() => ({ modules: [] })),
  ]);
  ctx.course = course;
  ctx.catalog = catalog;
  for (const mod of catalog.modules) {
    for (const l of mod.lectures) {
      l.module = mod.id; l.moduleTitle = mod.title;
      // a hardware video names the modules whose drone work it belongs to
      if (mod.labs) l.labs = Object.keys(mod.labs).filter((m) => mod.labs[m].includes(l.n));
      ctx.lectures.push(l); ctx.lectureById.set(l.id, l);
    }
  }
  for (const mod of course.modules) {
    ctx.moduleById.set(mod.id, mod);
    for (const l of mod.lessons) ctx.lessonById.set(l.id, { lesson: l, module: mod });
  }
}

(async () => {
  try {
    await loadData();
  } catch (e) {
    $("view").replaceChildren(el("div", { class: "pad" }, errorBox({ what: "The app could not load its course data.", error: e,
      cause: "Files inside the app could not be read.",
      next: "Try again. If it happens again, close the app and open it again.",
      retry: () => location.reload() })));
    return;
  }
  await practice.register().catch((e) => console.warn("practice:", e));
  zoom.install();
  $("gear").onclick = () => go("settings");
  fitBars();
  prefs.apply();
  focusWide();
  // After a restart, the extra entry of a guard from before may be the current one: step off it.
  if (history.state?.guard) await popOnce();
  window.addEventListener("hashchange", route);
  route();
})();
