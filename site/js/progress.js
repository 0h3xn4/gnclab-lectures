// Progress tab: what is done, per step kind and per module.
import { ctx, go, screen } from "./app.js";
import { el, bar, modNo } from "./util.js";
import * as store from "./store.js";
import { lessonSteps, lessonState, moduleProgress } from "./learn.js";
import * as backup from "./backup.js";
import { TIMING } from "./theme.js";

export const sections = [];   // (state) => node | null, added by other screens (review queue, exams)

export function show() {
  const v = screen({ title: "Progress" });
  const state = store.load();
  const tile = (n, of, label) => el("div", { class: "tile" },
    el("div", { class: "big-n" }, `${n}`, of === null ? null : el("span", { class: "muted small" }, ` / ${of}`)),
    el("div", { class: "muted small" }, label));
  // Lessons by status from test results over time (DID-16, DID-17): learned = passed again
  // after a delay; due = a review date has come. Reading and watching are not counted here.
  const lessons = ctx.course.modules.flatMap((m) => m.lessons);
  const states = lessons.map((l) => lessonState(l, state));
  const count = (f) => states.filter(f).length;
  v.append(el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Lessons"),
    el("div", { class: "tiles" },
      tile(count((x) => x.mark === "learned"), lessons.length, "Learned"),
      tile(count((x) => x.mark === "practised"), null, "Practised, review to come"),
      tile(count((x) => x.due > 0), null, "Due for review")),
    el("p", { class: "small muted" }, "Learned: every step done and every concept answered correctly again on a later review day.")));
  const byKind = new Map(), marks = new Map();
  for (const l of lessons)
    for (const s of lessonSteps(l, state)) {
      const into = s.mark ? marks : byKind;
      const k = into.get(s.key) || { label: s.label, done: 0, total: 0 };
      k.done += s.done; k.total++; into.set(s.key, k);
    }
  const tiles = el("div", { class: "tiles" }, [...byKind.values()].map((k) => tile(k.done, k.total, k.label)));
  v.append(el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Test steps done"), tiles,
    marks.size ? el("p", { class: "small muted" }, [...marks.values()].map((k) => `${k.label}: ${k.done} of ${k.total}`).join(" · "),
      ". These marks show your place; they do not count as progress.") : null));
  for (const s of sections) {
    const node = s(state);
    if (node) v.append(node);
  }
  const mods = el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Modules"));
  for (const mod of ctx.course.modules) {
    const p = moduleProgress(mod, state);
    mods.append(el("button", { class: "card", onclick: () => go(mod.id) },
      el("div", { class: "row" }, el("span", { class: "m-no" }, `M${modNo(mod.id)}`), el("span", { class: "t grow" }, mod.title),
        el("span", { class: "muted small" }, `${p.learned}/${mod.lessons.length} learned · ${Math.round(p.frac * 100)} %`)),
      bar(p.frac, `Module ${modNo(mod.id)} progress`)));
  }
  v.append(mods, backup.card(() => setTimeout(show, TIMING.restoredRefresh)),
    el("p", { class: "foot muted small" }, "Progress stays on this phone. Nothing is sent anywhere."));
}
