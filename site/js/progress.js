// Progress tab: what is done, per step kind and per module.
import { ctx, go, screen } from "./app.js";
import { el, bar, modNo } from "./util.js";
import * as store from "./store.js";
import { lessonSteps, moduleProgress } from "./learn.js";
import * as backup from "./backup.js";
import { TIMING } from "./theme.js";

export const sections = [];   // (state) => node | null, added by other screens (review queue, exams)

export function show() {
  const v = screen({ title: "Progress" });
  const state = store.load();
  const byKind = new Map();
  for (const mod of ctx.course.modules)
    for (const l of mod.lessons)
      for (const s of lessonSteps(l, state)) {
        const k = byKind.get(s.key) || { label: s.label, done: 0, total: 0 };
        k.done += s.done; k.total++; byKind.set(s.key, k);
      }
  const tiles = el("div", { class: "tiles" }, [...byKind.values()].map((k) =>
    el("div", { class: "tile" }, el("div", { class: "big-n" }, `${k.done}`, el("span", { class: "muted small" }, ` / ${k.total}`)),
      el("div", { class: "muted small" }, k.label))));
  v.append(el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Lesson steps done"), tiles));
  for (const s of sections) {
    const node = s(state);
    if (node) v.append(node);
  }
  const mods = el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Modules"));
  for (const mod of ctx.course.modules) {
    const p = moduleProgress(mod, state);
    mods.append(el("button", { class: "card", onclick: () => go(mod.id) },
      el("div", { class: "row" }, el("span", { class: "m-no" }, `M${modNo(mod.id)}`), el("span", { class: "t grow" }, mod.title),
        el("span", { class: "muted small" }, `${Math.round(p.frac * 100)} %`)),
      bar(p.frac, `Module ${modNo(mod.id)} progress`)));
  }
  v.append(mods, backup.card(() => setTimeout(show, TIMING.restoredRefresh)),
    el("p", { class: "foot muted small" }, "Progress stays on this phone. Nothing is sent anywhere."));
}
