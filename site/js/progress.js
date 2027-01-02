// Progress tab: what is done, per step kind and per module.
import { ctx, go, screen } from "./app.js";
import { el, bar, modNo } from "./util.js";
import * as store from "./store.js";
import { lessonSteps, lessonState, moduleProgress } from "./learn.js";
import * as backup from "./backup.js";
import * as prefs from "./prefs.js";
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
  v.append(goalSection(), retentionSection());
  const mods = el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Modules"));
  for (const mod of ctx.course.modules) {
    const p = moduleProgress(mod, state);
    mods.append(el("button", { class: "card", onclick: () => go(mod.id) },
      el("div", { class: "row" }, el("span", { class: "m-no" }, `M${modNo(mod.id)}`), el("span", { class: "t grow" }, mod.title),
        el("span", { class: "muted small" }, `${p.learned}/${mod.lessons.length} learned · ${Math.round(p.frac * 100)} %`)),
      bar(p.frac, `Module ${modNo(mod.id)} progress`)));
  }
  v.append(mods, backup.card(() => { prefs.apply(); setTimeout(show, TIMING.restoredRefresh); }),
    el("p", { class: "foot muted small" }, "Progress stays on this phone. Nothing is sent anywhere."));
}

// ---------- retention at the delayed test (DID-23), the same rule as adcs_academy.retention ----------
// A delayed test is the first answer to a concept on a day after the day of its previous answer.
// Exam lines are left out (the exam logs only missed drill questions).
export const MIN_TESTS = 3;
export function delayedTests(log) {
  const last = new Map(), seen = new Set(), out = [];
  for (const ev of log) {
    if (ev.event !== "drill" || ev.source === "exam" || !ev.concept || !ev.day) continue;
    const prev = last.get(ev.concept);
    if (prev && prev < ev.day && !seen.has(ev.concept + "@" + ev.day)) out.push(ev);
    seen.add(ev.concept + "@" + ev.day);
    last.set(ev.concept, ev.day);
  }
  return out;
}

export function retention(log) {
  const lessonOf = new Map();
  for (const m of ctx.course.modules) for (const l of m.lessons) for (const c of l.concepts) lessonOf.set(c, l);
  const rows = new Map(), items = new Map();
  for (const ev of delayedTests(log)) {
    const l = lessonOf.get(ev.concept);
    if (!l) continue;
    const r = rows.get(l.id) || { l, tests: 0, passed: 0 };
    r.tests++; r.passed += ev.correct ? 1 : 0; rows.set(l.id, r);
    const key = ev.concept + (ev.kind != null ? ` #${ev.kind}` : "");
    const it = items.get(key) || { key, tests: 0, passed: 0 };
    it.tests++; it.passed += ev.correct ? 1 : 0; items.set(key, it);
  }
  const rate = (x) => x.passed / x.tests;
  const weak = (list) => list.filter((x) => x.tests >= MIN_TESTS && x.passed < x.tests).sort((a, b) => rate(a) - rate(b));
  return { rows: [...rows.values()], weakLessons: weak([...rows.values()]).slice(0, 3), weakItems: weak([...items.values()]).slice(0, 5) };
}

function retentionSection() {
  const r = retention(store.readLog());
  const sec = el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Retention"),
    el("p", { class: "small muted" }, "Delayed tests: your first answer to a concept a day or more after the previous one."));
  if (!r.rows.length) {
    sec.append(el("p", { class: "small muted" }, "No delayed tests yet. They start when you review a concept a day or more after you drilled it."));
    return sec;
  }
  const pct = (x) => `${Math.round((100 * x.passed) / x.tests)} %`;
  sec.append(el("ul", { class: "small retention" }, r.rows.map((x) =>
    el("li", {}, `M${modNo(x.l.id)} · L${x.l.n} ${x.l.title}: ${x.passed} of ${x.tests} passed (${pct(x)})`))));
  if (r.weakLessons.length) sec.append(el("p", { class: "small" }, "Weakest lessons (re-read them, then review): ",
    r.weakLessons.map((x) => `M${modNo(x.l.id)} · L${x.l.n} (${pct(x)})`).join(", "), "."));
  if (r.weakItems.length) sec.append(el("p", { class: "small muted" }, "Weakest items: ",
    r.weakItems.map((x) => `${x.key} (${pct(x)})`).join(", "), "."));
  sec.append(el("p", { class: "small muted" }, `A lesson or item needs ${MIN_TESTS} delayed tests or more to be listed as weak.`));
  return sec;
}

// ---------- weekly goal (DID-19) ----------
function goalSection() {
  const sec = el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Weekly goal"));
  const line = el("p", {}, store.goalText());
  const input = el("input", { type: "number", min: "0", max: "3000", step: "10", inputmode: "numeric", class: "answer goal-input",
    "aria-label": "Minutes per week", value: String(store.getGoal() || "") , placeholder: "e.g. 120" });
  const msg = el("p", { class: "small muted", role: "status" });
  const save = el("button", { class: "btn" }, "Save");
  save.onclick = () => {
    const n = Number(input.value || 0);
    if (!Number.isFinite(n) || n < 0) { msg.textContent = "Give 0 or more minutes."; return; }
    store.setGoal(n);
    line.textContent = store.goalText();
    msg.textContent = n > 0 ? `Saved: ${Math.round(n)} min per week.` : "Goal removed.";
  };
  sec.append(line, el("div", { class: "row" }, input, save), msg,
    el("p", { class: "small muted" }, "Minutes per week that you plan to practise. Counted: drill answers, time on lesson pages, exams. 0 removes the goal."));
  return sec;
}
