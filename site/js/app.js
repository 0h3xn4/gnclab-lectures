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

export const ctx = {
  course: { modules: [] },
  catalog: { modules: [] },
  lectures: [],          // all published lectures in course order
  lectureById: new Map(),
  lessonById: new Map(), // "m01.L3" -> {lesson, module}
  moduleById: new Map(),
  cleanup: null,         // set by the screen on show: called before the next screen
};

// Routes: [pattern, tab, handler]. Handlers get the match and return nothing.
const routes = [
  [/^(learn)?$/, "learn", () => learn.home()],
  [/^(m\d\d)$/, "learn", (m) => learn.module(m[1])],
  [/^(m\d\d\.L\d+)$/, "learn", (m) => learn.lesson(m[1])],
  [/^(m\d\d)\/project$/, "learn", (m) => learn.project(m[1])],
  [/^lectures$/, "lectures", () => lectures.list()],
  [/^watch\/(m\d\d\.L\d+)$/, "lectures", (m) => lectures.player(m[1])],
  [/^progress$/, "progress", () => progressView.show()],
  [/^practice$/, "practice", () => practice.show()],
  [/^exams$/, "exams", () => exam.list()],
  [/^exam\/(m\d\d)$/, "exams", (m) => exam.exam(m[1])],
  [/^code\/(m\d\d)(?:\/(L\d+))?$/, "learn", (m) => code.editor(m[1], m[2])],
];

let navigated = false;    // true once the app changed the hash itself, so "back" stays in the app
export function go(hash) { navigated = true; location.hash = hash ? `#${hash}` : ""; }

// Each screen calls this first: sets the header and the back target, returns the cleared view.
export function screen({ title, back = null }) {
  $("heading").textContent = title;
  document.title = title === APP_NAME ? APP_NAME : `${title} · ${APP_NAME}`;
  const b = $("back");
  b.hidden = back == null;
  b.onclick = () => (navigated && history.length > 1 ? history.back() : go(back));
  const v = $("view");
  v.replaceChildren();
  window.scrollTo(0, 0);
  return v;
}

function route() {
  if (ctx.cleanup) { try { ctx.cleanup(); } catch (e) { console.warn(e); } ctx.cleanup = null; }
  const hash = decodeURIComponent(location.hash.slice(1));
  for (const [re, tab, fn] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    for (const a of document.querySelectorAll("#tabs a")) a.classList.toggle("on", a.dataset.tab === tab);
    fn(m);
    return;
  }
  go("");
}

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
      ctx.lectures.push(l); ctx.lectureById.set(l.id, l);
    }
  }
  for (const mod of course.modules) {
    ctx.moduleById.set(mod.id, mod);
    for (const l of mod.lessons) ctx.lessonById.set(l.id, { lesson: l, module: mod });
  }
}

(async () => {
  const net = () => { $("net").hidden = navigator.onLine; };
  window.addEventListener("online", net); window.addEventListener("offline", net); net();
  try {
    await loadData();
  } catch (e) {
    $("view").replaceChildren(el("p", { class: "pad muted" }, "The app could not load its course data."));
    return;
  }
  await practice.register().catch((e) => console.warn("practice:", e));
  zoom.install();
  window.addEventListener("hashchange", route);
  route();
})();
