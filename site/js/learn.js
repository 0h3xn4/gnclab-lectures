// Learn tab: course home, module page, lesson page, project brief.
import { ctx, go, here, screen } from "./app.js";
import { $, el, bar, srOnly, fmt, modNo, APP_NAME, today } from "./util.js";
import * as store from "./store.js";
import { TIMING } from "./theme.js";
import { errorBox } from "./errors.js";

// ---------- what "done" means for a lesson ----------
// Each lesson has steps. A step that the app cannot offer yet is left out.
export const stepKinds = [];   // extra steps registered by other screens: (lesson, state) => step | null

// The steps of a lesson. "Read" and "Lecture" are marks (mark: true): they show where you
// are, but progress counts only the steps with a test result (drills, derivations, code), as
// on the computer (DID-16).
export function lessonSteps(l, state = store.load()) {
  const s = state.lessons[l.id] || {};
  const steps = [{ key: "read", label: "Read", done: !!s.read, mark: true }];
  const lec = ctx.lectureById.get(l.id);
  if (lec) steps.push({ key: "watch", label: "Lecture", done: !!store.watch.get(l.id).done, mark: true });
  for (const kind of stepKinds) {
    const st = kind(l, state);
    if (st) steps.push(st);
  }
  return steps;
}

export const testSteps = (l, state = store.load()) => lessonSteps(l, state).filter((s) => !s.mark);

// Status of a lesson from test results only, as adcs_academy/progress.py lesson_mark (DID-17):
//   learned:   every test step done, and every concept passed again after a delay (box >= 2);
//   practised: every test step done once, a review is still to come;
//   started:   some work recorded;  new: nothing yet.
// due: concepts of the lesson whose review date has come; reviewOn: the first review date of a
// concept that is not learned yet.
export function lessonState(l, state = store.load()) {
  const tests = testSteps(l, state);
  const day = today();
  const entries = l.concepts.map((c) => state.concepts[c]).filter(Boolean);
  const due = entries.filter((e) => e.due <= day).length;
  const waiting = entries.filter((e) => e.box < store.LEARNED_BOX).map((e) => e.due).sort();
  const practised = tests.length > 0 && tests.every((s) => s.done);
  const learned = practised && l.concepts.every((c) => (state.concepts[c]?.box || 0) >= store.LEARNED_BOX);
  const started = entries.length > 0 || tests.some((s) => s.done) || l.derivations?.some((d) => state.derivations[d]?.tries);
  return { mark: learned ? "learned" : practised ? "practised" : started ? "started" : "new",
           due, reviewOn: waiting[0] || null, tests: tests.length };
}

const STATE_WORDS = { learned: "Learned", practised: "Practised" };
// One chip for the status after a delay: "Review due" wins over the rest.
function stateChip(st) {
  if (st.due) return el("span", { class: "chip next" }, "Review due");
  if (STATE_WORDS[st.mark]) return el("span", { class: `chip ${st.mark === "learned" ? "ok" : ""}`,
    title: st.mark === "learned" ? "Every concept passed again after a delay" : "Every step done once; a review is still to come" }, STATE_WORDS[st.mark]);
  return null;
}

const stepIcons = (steps, st = null) => el("span", { class: "steps" },
  steps.map((s) => el("span", { class: `step ${s.done ? "done" : ""} ${s.mark ? "mark" : ""}`, title: `${s.label}${s.done ? ": done" : ""}` }, s.label, s.done ? srOnly(" done") : null)),
  st ? stateChip(st) : null);

// Progress of a module: the share of test steps done, and the lessons learned.
export function moduleProgress(mod, state = store.load()) {
  let done = 0, total = 0, learned = 0;
  for (const l of mod.lessons) {
    for (const s of testSteps(l, state)) { total++; done += s.done; }
    if (lessonState(l, state).mark === "learned") learned++;
  }
  return { done, total, frac: total ? done / total : 0, learned };
}

// The first lesson with a test step not done. A lesson without test steps here (e.g. the C
// build of Module 10, or no Python engine) falls back to its Read mark, so it does not block.
function nextLesson(state) {
  for (const mod of ctx.course.modules)
    for (const l of mod.lessons) {
      // a passed module exam: only the code steps stay required (DID-07), as the course's next_steps
      const tests = testSteps(l, state).filter((s) => !store.examPassed(mod.id, state) || s.key === "code");
      if (store.examPassed(mod.id, state) && !tests.length) continue;
      if (tests.length ? tests.some((s) => !s.done) : !state.lessons[l.id]?.read) return { l, mod };
    }
  return null;
}

// ---------- screens ----------
export function home() {
  const v = screen({ title: APP_NAME });
  const state = store.load();
  if (!ctx.course.modules.length) {
    v.append(el("p", { class: "pad muted" }, "No course content in this build."));
    return;
  }
  const nxt = nextLesson(state);
  if (nxt) {
    const steps = lessonSteps(nxt.l, state);
    const at = store.pos.get(nxt.l.id);
    v.append(el("section", { class: "pad" },
      el("h2", { class: "kicker" }, steps.some((s) => s.done) || at ? "Continue" : "Up next"),
      el("button", { class: "card big", onclick: () => go(nxt.l.id) },
        el("div", { class: "muted small" }, `Module ${modNo(nxt.mod.id)} · Lesson ${nxt.l.n}`),
        el("div", { class: "t" }, nxt.l.title),
        at && at.k > 0 ? el("div", { class: "muted small" }, `Last time: part ${at.k + 1} of ${at.n}, ${at.title}`) : null,
        stepIcons(steps, lessonState(nxt.l, state)))));
  }
  const goal = store.getGoal(state);
  if (goal) v.append(el("section", { class: "pad goal-line" }, el("div", { class: "small muted" }, store.goalText(state)),   // DID-19
    bar(store.minutesThisWeek(today(), state) / goal, "Weekly goal")));
  // Concepts due for review (spaced repetition): a reminder where the day starts (UX audit AUX-18).
  const due = store.dueConcepts().filter((c) => ctx.course.modules.some((m) => m.concepts?.[c])).length;   // as the Practice tab
  const dueD = store.dueDerivations().filter((d) => ctx.course.modules.some((m) => m.derivations?.[d])).length;
  if ((due || dueD) && $("tabs").querySelector('a[data-tab="practice"]:not([hidden])')) {
    const what = [due ? `${due} concept${due > 1 ? "s" : ""}` : "", dueD ? `${dueD} derivation${dueD > 1 ? "s" : ""}` : ""].filter(Boolean).join(" and ");
    v.append(el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Review"),
      el("button", { class: "card", onclick: () => go("practice") },
        el("div", { class: "t" }, `${what} due today`),
        el("div", { class: "muted small" }, "A few minutes. Each review brings a concept up a level."))));
  }
  const list = el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Modules"));
  // As `adcs-academy next`: a module opens when the exam of the module before it is passed.
  let closedBy = null;
  for (const mod of ctx.course.modules) {
    const p = moduleProgress(mod, state);
    const passed = store.examPassed(mod.id, state);
    list.append(el("button", { class: `card ${closedBy ? "locked" : ""}`, onclick: () => go(mod.id) },
      el("div", { class: "row" }, el("span", { class: "m-no" }, `M${modNo(mod.id)}`),
        el("span", { class: "t grow" }, mod.title),
        passed ? el("span", { class: "chip ok" }, "exam passed") : null),
      el("div", { class: "muted small" }, closedBy
        ? `Opens after the Module ${modNo(closedBy.id)} exam · ${mod.lessons.length} lessons`
        : `${mod.lessons.length} lessons · ${p.learned} learned · ${Math.round(p.frac * 100)} % practised`),
      closedBy && !p.done ? null : bar(p.frac, `Module ${modNo(mod.id)} progress`)));
    if (!passed && !closedBy) closedBy = mod;
  }
  const about = ctx.course.about;   // courses before 0.29.0 do not have these pages
  v.append(list);
  if (about) v.append(el("section", { class: "pad" }, el("h2", { class: "kicker" }, "About the course"),
    el("p", { class: "small muted" }, "For learning only. It can contain errors and comes without any warranty. ",
      "The authors and organisations named as sources have not checked or endorsed it."),
    el("div", { class: "row" }, Object.entries(about).map(([name, page]) =>
      el("button", { class: "btn", onclick: () => go(`about/${name}`) }, page.title)))));
  v.append(el("p", { class: "foot muted small" }, `Course ${ctx.course.course_version || ""} · everything stays on this phone.`));
}

// The course's pages "Sources" and "Disclaimer".
export async function about(name) {
  const page = ctx.course.about?.[name];
  if (!page) return go("");
  const v = screen({ title: page.title, back: "" });
  const body = el("article", { class: "lesson pad" });
  v.append(body);
  try { body.innerHTML = await pageHTML(page.page); }
  catch (e) {
    body.replaceChildren(errorBox({ what: "This page could not be opened.", error: e,
      cause: "The page file is missing from this version of the app, or it could not be read.",
      next: "Try again. If it is still missing, install the newest version of the app.", retry: () => about(name) }));
  }
}

export function module(id) {
  const mod = ctx.moduleById.get(id);
  if (!mod) return go("");
  const v = screen({ title: `Module ${modNo(id)}`, back: "learn" });
  const state = store.load();
  const p = moduleProgress(mod, state);
  v.append(el("section", { class: "pad" },
    el("h2", {}, mod.title),
    el("p", { class: "muted" }, mod.summary),
    el("div", { class: "muted small" }, `About ${mod.weeks} weeks · ${p.learned}/${mod.lessons.length} lessons learned · ${p.done}/${p.total} test steps done`),
    bar(p.frac, "Module progress")));
  const list = el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Lessons"));
  for (const l of mod.lessons) {
    list.append(el("button", { class: "card", onclick: () => go(l.id) },
      el("div", { class: "t" }, `${l.n}. ${l.title}`),
      el("div", { class: "muted small" }, `Read ~${l.minutes_read} min${l.work ? ` · work ${l.work}` : ""}`),
      stepIcons(lessonSteps(l, state), lessonState(l, state))));
  }
  v.append(list);
  const more = el("section", { class: "pad" });
  for (const extra of moduleExtras) {
    const node = extra(mod, state);
    if (node) more.append(node);
  }
  if (mod.project) {
    more.append(el("button", { class: "card", onclick: () => go(`${id}/project`) },
      el("div", { class: "kicker" }, "Module project"),
      el("div", { class: "t" }, mod.project.title.replace(/^M\d+ project\s*[—-]\s*/, "")),
      el("div", { class: "muted small" }, "Read the brief here. You build the project on a computer.")));
  }
  if (mod.hardware) more.append(el("p", { class: "muted small" }, `Hardware: ${mod.hardware}`));
  for (const lec of ctx.lectures.filter((l) => l.labs?.includes(id))) {
    more.append(el("button", { class: "card", onclick: () => go(`watch/${lec.id}`) },
      el("div", { class: "kicker" }, "Drone video"),
      el("div", { class: "t" }, lec.title),
      el("div", { class: "muted small" }, `${fmt(lec.duration)} · for the drone work of this module`)));
  }
  v.append(more);
}
// ---------- course tree (wide windows, UX audit AUX-05) ----------
// From 840 px wide, a lesson, module or lecture shows the course next to it: the modules
// with their progress, and the lessons of the open module. Hidden by CSS below that width.
export function tree(hash) {
  const nav = $("tree");
  const m = /^(?:watch\/|code\/)?(m\d\d)(?:[./](L\d+))?/.exec(hash || "");
  if (!m || !ctx.course.modules.length) { nav.replaceChildren(); delete document.body.dataset.tree; return; }
  document.body.dataset.tree = "";
  const state = store.load();
  const cur = m[2] ? `${m[1]}.${m[2]}` : null;
  const list = el("ul", { class: "tree-list" });
  let closedBy = null;
  for (const mod of ctx.course.modules) {
    const p = moduleProgress(mod, state);
    const open = mod.id === m[1];
    const item = el("li", {}, el("a", { href: `#${mod.id}`, class: `tree-mod ${open ? "open" : ""}`, "aria-current": open && !cur ? "page" : null },
      el("span", { class: "m-no" }, `M${modNo(mod.id)}`), el("span", { class: "grow" }, mod.title),
      el("span", { class: "muted small" }, closedBy ? "" : `${Math.round(p.frac * 100)} %`, closedBy ? null : srOnly(" practised")),
      closedBy ? srOnly(` (opens after the Module ${modNo(closedBy.id)} exam)`) : null));
    if (open) {
      item.append(el("ul", {}, mod.lessons.map((l) => {
        const done = lessonState(l, state).mark === "learned";
        return el("li", {}, el("a", { href: `#${l.id}`, class: "tree-lesson", "aria-current": l.id === cur ? "page" : null },
          el("span", { class: "grow" }, `${l.n}. ${l.title}`),
          done ? el("span", { class: "tick ok", "aria-hidden": "true" }, "✓") : null, done ? srOnly(" (learned)") : null));
      })));
    }
    list.append(item);
    if (!store.examPassed(mod.id, state) && !closedBy) closedBy = mod;
  }
  nav.replaceChildren(el("h2", { class: "kicker" }, "Course"), list);
  nav.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
}

export const moduleExtras = [];   // (module, state) => node | null, e.g. the exam card

// Lesson hooks: placeholders in the lesson HTML that other screens fill.
export const hooks = {
  check(node, l) {
    node.append(el("div", { class: "callout" },
      el("strong", {}, "Code exercise. "),
      `Write the Lesson ${l.n} functions in your workspace and run `, el("code", {}, `adcs-academy check ${l.id}`),
      " on a computer."));
  },
  derive(node, l, mod) {
    node.append(el("div", { class: "callout" }, "Derive on paper first. Answer checking for these items comes with the practice update."));
  },
  drill(node, l) {
    node.append(el("div", { class: "callout" }, "Drills come with the practice update. On a computer: ",
      el("code", {}, `adcs-academy drill ${l.id}`), "."));
  },
  try(node) {
    const ids = (node.dataset.concepts || "").split(",").filter(Boolean);
    node.append(el("div", { class: "callout" }, el("strong", {}, "Quick check. "), "On a computer: ",
      ...ids.flatMap((c, k) => [k ? ", " : "", el("code", {}, `adcs-academy drill ${c}`)]), "."));
  },
};
export const pageFixups = [];   // (container, lesson, module) => void, after the page is shown

const pageCache = new Map();
async function pageHTML(url) {
  if (!pageCache.has(url)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    pageCache.set(url, await res.text());
  }
  return pageCache.get(url);
}

// Time on a lesson page counts toward the weekly goal (DID-19): logged when you leave the page
// or the app goes to the background, at most 30 min per visit.
let pageVisit = null;
function flushPage() {
  if (!pageVisit) return;
  if (pageVisit.paused) { pageVisit = null; return; }
  const secs = Math.round((Date.now() - pageVisit.t) / 1000);
  if (secs >= 5) store.logEvent("page", { lesson: pageVisit.id, seconds: Math.min(secs, 1800) });
  pageVisit = null;
}
addEventListener("hashchange", flushPage);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { const id = pageVisit?.id; flushPage(); pageVisit = id ? { id, t: 0, paused: true } : null; }
  else if (pageVisit?.paused) pageVisit = { id: pageVisit.id, t: Date.now() };
});

export async function lesson(id) {
  flushPage();
  pageVisit = { id, t: Date.now() };
  const found = ctx.lessonById.get(id);
  if (!found) return go("");
  const { lesson: l, module: mod } = found;
  const v = screen({ title: `M${modNo(mod.id)} · L${l.n}`, back: mod.id });
  const still = here();
  const head = el("section", { class: "pad" },
    el("div", { class: "muted small" }, `Module ${modNo(mod.id)}: ${mod.title}`),
    el("h2", {}, l.title),
    el("div", { class: "muted small" }, `Read ~${l.minutes_read} min${l.work ? ` · work ${l.work}` : ""}`));
  const lec = ctx.lectureById.get(id);
  if (lec) {
    const w = store.watch.get(id);
    head.append(el("button", { class: "card lecture-card", onclick: () => go(`watch/${id}`) },
      el("img", { src: lec.poster, alt: "", width: 112, height: 63 }),
      el("span", { class: "info" },
        el("div", { class: "t" }, "Watch the lecture ", w.done ? el("span", { class: "tick", "aria-hidden": "true" }, "✓") : null, w.done ? srOnly("(watched)") : null),
        el("div", { class: "muted small" }, fmt(lec.duration)),
        !w.done && w.pos ? bar(w.pos / lec.duration, "Watched so far") : null)));
  }
  v.append(head);
  const body = el("article", { class: "lesson pad" }, el("p", { class: "muted" }, "Loading…"));
  v.append(body);
  try {
    const page = await pageHTML(l.page);
    if (!still()) return;          // the learner left while the page loaded
    body.innerHTML = page;
  } catch (e) {
    body.replaceChildren(errorBox({ what: "This lesson page could not be opened.", error: e,
      cause: "The page file is missing from this version of the app, or it could not be read.",
      next: "Try again. If it is still missing, install the newest version of the app.", retry: () => lesson(id) }));
    return;
  }
  for (const node of body.querySelectorAll(".hook")) {
    const fn = hooks[node.dataset.hook];
    if (fn) fn(node, l, mod);
  }
  for (const fix of pageFixups) fix(body, l, mod);
  trackPlace(id, l, body, head);

  const i = mod.lessons.indexOf(l);
  const nextL = mod.lessons[i + 1];
  const readBtn = el("button", { class: "btn" });
  const paint = () => {
    const r = !!store.lesson(id).read;
    readBtn.textContent = r ? "✓ Read" : "Mark as read";
    readBtn.classList.toggle("on", r);
  };
  readBtn.onclick = () => { store.setRead(id, !store.lesson(id).read); paint(); };
  paint();
  v.append(el("section", { class: "pad row buttons end" }, readBtn, el("span", { class: "grow" }),
    nextL ? el("button", { class: "btn primary", onclick: () => go(nextL.id) }, "Next lesson ›")
      : el("button", { class: "btn primary", onclick: () => go(mod.id) }, "Module overview ›")));
}

// ---------- where the learner is in a lesson ----------
// The parts of a lesson are its headings (about 1-2 minutes of reading each). The current
// part and the scroll offset after its heading are saved while the learner scrolls. After a
// restart of the app the lesson opens at the same place; on a normal visit a recap at the top
// says where the learner stopped and offers to continue there.
function trackPlace(id, l, body, head) {
  const parts = [...body.querySelectorAll("h2, h3")].filter((h) => !h.closest(".sec-head"));
  if (parts.length < 2) return;
  const where = $("where");
  const stickyTop = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sticky-top")) || 0;
  const pageTop = (e) => e.getBoundingClientRect().top + scrollY;
  const current = () => {
    const line = scrollY + stickyTop() + 8;
    let k = -1;
    parts.forEach((h, i) => { if (pageTop(h) <= line) k = i; });
    return k;
  };
  const show = (k) => {
    where.hidden = k < 0;
    where.textContent = `${k + 1}/${parts.length}`;
    where.setAttribute("aria-label", `Part ${k + 1} of ${parts.length}`);
  };
  const jump = (p) => {
    const h = parts[Math.min(p.k, parts.length - 1)];
    if (h) scrollTo(0, Math.max(0, pageTop(h) - stickyTop() + (p.off || 0)));
  };

  const saved = store.pos.get(id);
  const steps = lessonSteps(l);
  if (saved && saved.k > 0 && steps.some((s) => !s.done)) {
    head.append(el("div", { class: "callout recap", role: "note" },
      el("p", {}, el("strong", {}, "Last time "), `you stopped at part ${saved.k + 1} of ${parts.length}: ${saved.title}.`),
      stepIcons(steps),
      el("button", { class: "btn tonal", onclick: () => jump(saved) }, "Continue there")));
  }

  let timer = null;
  const save = () => {
    clearTimeout(timer); timer = null;
    const k = current();
    if (k < 0) return;
    const off = Math.round(scrollY - (pageTop(parts[k]) - stickyTop()));
    store.pos.set(id, { k, n: parts.length, title: parts[k].textContent.trim(), off });
  };
  const onScroll = () => {
    show(current());
    clearTimeout(timer); timer = setTimeout(save, TIMING.placeSaveDelay);
  };
  const onHide = () => { if (document.hidden && timer) save(); };
  addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("visibilitychange", onHide);
  const prev = ctx.cleanup;
  ctx.cleanup = () => {
    if (timer) save();
    removeEventListener("scroll", onScroll);
    document.removeEventListener("visibilitychange", onHide);
    prev?.();
  };

  // after a restart: the same place, once the figures have their size
  if (ctx.firstScreen && saved) {
    const imgs = [...body.querySelectorAll("img")].filter((i) => !i.complete);
    Promise.race([Promise.all(imgs.map((i) => new Promise((ok) => { i.onload = i.onerror = ok; }))), new Promise((ok) => setTimeout(ok, 2000))])
      .then(() => { if (body.isConnected) jump(saved); });
  }
  show(current());
}

export async function project(id) {
  const mod = ctx.moduleById.get(id);
  if (!mod?.project) return go(id);
  const v = screen({ title: `M${modNo(id)} project`, back: id });
  const body = el("article", { class: "lesson pad" });
  v.append(el("section", { class: "pad" }, el("h2", {}, mod.project.title)), body);
  try { body.innerHTML = await pageHTML(mod.project.page); }
  catch (e) {
    body.replaceChildren(errorBox({ what: "The project brief could not be opened.", error: e,
      cause: "The page file is missing from this version of the app, or it could not be read.",
      next: "Try again. If it is still missing, install the newest version of the app.", retry: () => project(id) }));
  }
  body.prepend(el("div", { class: "callout" }, "You build the project on a computer and review it yourself against the acceptance criteria. ",
    "The project does not gate the next module; the module exam does."));
}
