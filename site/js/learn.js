// Learn tab: course home, module page, lesson page, project brief.
import { ctx, go, screen } from "./app.js";
import { el, bar, srOnly, fmt, modNo, APP_NAME } from "./util.js";
import * as store from "./store.js";

// ---------- what "done" means for a lesson ----------
// Each lesson has steps. A step that the app cannot offer yet is left out.
export const stepKinds = [];   // extra steps registered by other screens: (lesson, state) => step | null

export function lessonSteps(l, state = store.load()) {
  const s = state.lessons[l.id] || {};
  const steps = [{ key: "read", label: "Read", done: !!s.read }];
  const lec = ctx.lectureById.get(l.id);
  if (lec) steps.push({ key: "watch", label: "Lecture", done: !!store.watch.get(l.id).done });
  for (const kind of stepKinds) {
    const st = kind(l, state);
    if (st) steps.push(st);
  }
  return steps;
}

const stepIcons = (steps) => el("span", { class: "steps" },
  steps.map((s) => el("span", { class: `step ${s.done ? "done" : ""}`, title: `${s.label}${s.done ? ": done" : ""}` }, s.label, s.done ? srOnly(" done") : null)));

export function moduleProgress(mod, state = store.load()) {
  let done = 0, total = 0;
  for (const l of mod.lessons) for (const s of lessonSteps(l, state)) { total++; done += s.done; }
  return { done, total, frac: total ? done / total : 0 };
}

function nextLesson(state) {
  for (const mod of ctx.course.modules)
    for (const l of mod.lessons)
      if (lessonSteps(l, state).some((s) => !s.done)) return { l, mod };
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
    v.append(el("section", { class: "pad" },
      el("h2", { class: "kicker" }, steps.some((s) => s.done) ? "Continue" : "Up next"),
      el("button", { class: "card big", onclick: () => go(nxt.l.id) },
        el("div", { class: "muted small" }, `Module ${modNo(nxt.mod.id)} · Lesson ${nxt.l.n}`),
        el("div", { class: "t" }, nxt.l.title),
        stepIcons(steps))));
  }
  const list = el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Modules"));
  // As `gnclab next`: a module opens when the exam of the module before it is passed.
  let closedBy = null;
  for (const mod of ctx.course.modules) {
    const p = moduleProgress(mod, state);
    const passed = store.examPassed(mod.id, state);
    list.append(el("button", { class: "card", onclick: () => go(mod.id) },
      el("div", { class: "row" }, el("span", { class: "m-no" }, `M${modNo(mod.id)}`),
        el("span", { class: "t grow" }, mod.title),
        passed ? el("span", { class: "small ok" }, "exam passed") : null),
      el("div", { class: "muted small" }, closedBy
        ? `Opens after the Module ${modNo(closedBy.id)} exam · ${mod.lessons.length} lessons`
        : `${mod.lessons.length} lessons · about ${mod.weeks} weeks · ${Math.round(p.frac * 100)} % done`),
      bar(p.frac, `Module ${modNo(mod.id)} progress`)));
    if (!passed && !closedBy) closedBy = mod;
  }
  v.append(list, el("p", { class: "foot muted small" }, `Course ${ctx.course.course_version || ""} · everything stays on this phone.`));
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
    el("div", { class: "muted small" }, `About ${mod.weeks} weeks · ${p.done}/${p.total} steps done`),
    bar(p.frac, "Module progress")));
  const list = el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Lessons"));
  for (const l of mod.lessons) {
    list.append(el("button", { class: "card", onclick: () => go(l.id) },
      el("div", { class: "t" }, `${l.n}. ${l.title}`),
      el("div", { class: "muted small" }, `Read ~${l.minutes_read} min${l.work ? ` · work ${l.work}` : ""}`),
      stepIcons(lessonSteps(l, state))));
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
  v.append(more);
}
export const moduleExtras = [];   // (module, state) => node | null, e.g. the exam card

// Lesson hooks: placeholders in the lesson HTML that other screens fill.
export const hooks = {
  check(node, l) {
    node.append(el("div", { class: "callout" },
      el("strong", {}, "Code exercise. "),
      `Write the Lesson ${l.n} functions in your workspace and run `, el("code", {}, `gnclab check ${l.id}`),
      " on a computer."));
  },
  derive(node, l, mod) {
    node.append(el("div", { class: "callout" }, "Derive on paper first. Answer checking for these items comes with the practice update."));
  },
  drill(node, l) {
    node.append(el("div", { class: "callout" }, "Drills come with the practice update. On a computer: ",
      el("code", {}, `gnclab drill ${l.id}`), "."));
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

export async function lesson(id) {
  const found = ctx.lessonById.get(id);
  if (!found) return go("");
  const { lesson: l, module: mod } = found;
  const v = screen({ title: `M${modNo(mod.id)} · L${l.n}`, back: mod.id });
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
    body.innerHTML = await pageHTML(l.page);
  } catch {
    body.replaceChildren(el("p", { class: "muted" }, "This lesson page is missing from the app."));
    return;
  }
  for (const node of body.querySelectorAll(".hook")) {
    const fn = hooks[node.dataset.hook];
    if (fn) fn(node, l, mod);
  }
  for (const fix of pageFixups) fix(body, l, mod);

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

export async function project(id) {
  const mod = ctx.moduleById.get(id);
  if (!mod?.project) return go(id);
  const v = screen({ title: `M${modNo(id)} project`, back: id });
  const body = el("article", { class: "lesson pad" });
  v.append(el("section", { class: "pad" }, el("h2", {}, mod.project.title)), body);
  try { body.innerHTML = await pageHTML(mod.project.page); }
  catch { body.textContent = "The project brief is missing from the app."; }
  body.prepend(el("div", { class: "callout" }, "You build the project on a computer and review it yourself against the acceptance criteria. ",
    "The project does not gate the next module; the module exam does."));
}
