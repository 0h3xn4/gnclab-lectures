// Progress on this device. Two parts in localStorage:
// - "gnclab:progress": lecture watch progress {lectureId: {pos, done, t}} (unchanged from the
//   lectures app, so existing progress stays);
// - "gnclab:state": course progress in the shape of gnclab's progress/state.json (format 2):
//   concepts (Leitner boxes), lessons (read, grader runs), derivations, interview, exams.
//   So the file can move between the app and `gnclab` on a computer.
import { today, addDays } from "./util.js";

const WATCH_KEY = "gnclab:progress";
const STATE_KEY = "gnclab:state";
export const INTERVALS = [0, 1, 3, 7, 16, 35, 80];   // days per Leitner box, as gnclab/state.py
export const PASS_MARK = 7.0;
// Exam kinds that open the next module, as gnclab/state.py GATE_KINDS: "exam" (the offline
// module exam, here and `gnclab exam`), "oral" (optional /examine in Claude Code on a
// computer), "written" (this app's exam before version 0.15 of the course; passes stay).
export const GATE_KINDS = ["exam", "oral", "written"];
export const STATE_VERSION = 2;
// A concept is "learned" when it was answered correctly again on a review day, a day or more
// after the first correct answer: Leitner box 2 or higher (as LEARNED_BOX in gnclab/progress.py).
export const LEARNED_BOX = 2;

const read = (k, dflt) => { try { return JSON.parse(localStorage.getItem(k)) ?? dflt; } catch { return dflt; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export const watch = {
  all() { return read(WATCH_KEY, {}); },
  get(id) { return this.all()[id] || {}; },
  set(id, patch) {
    const all = this.all();
    all[id] = { ...all[id], ...patch, t: Date.now() };
    write(WATCH_KEY, all);
  },
};

const empty = () => ({ version: STATE_VERSION, concepts: {}, lessons: {}, derivations: {}, interview: {}, exams: [] });

export function load() {
  const s = read(STATE_KEY, null) || empty();
  for (const [k, v] of Object.entries(empty())) if (!(k in s)) s[k] = v;
  return s;
}
function change(fn) {
  const s = load();
  const r = fn(s);
  write(STATE_KEY, s);
  return r;
}

export const lesson = (id) => load().lessons[id] || {};

export function setRead(id, on) {
  change((s) => {
    const e = (s.lessons[id] ||= {});
    if (on) e.read = e.read || today(); else delete e.read;
  });
}

// One drill answer: the Leitner rule of gnclab/state.py record_concept.
export function recordConcept(cid, correct, day = today()) {
  return change((s) => {
    const e = (s.concepts[cid] ||= { box: 0, due: day, right: 0, wrong: 0 });
    if (correct) {
      e.right += 1;
      if (e.due <= day) {
        e.box = Math.min(e.box + 1, INTERVALS.length - 1);
        e.due = addDays(day, INTERVALS[e.box]);
      }
    } else {
      e.box = 1; e.wrong += 1; e.due = addDays(day, INTERVALS[1]);
    }
    e.last = day;
    return { ...e };
  });
}

export function dueConcepts(day = today()) {
  const c = load().concepts;
  return Object.entries(c).filter(([, e]) => e.due <= day).sort((a, b) => (a[1].due < b[1].due ? -1 : 1)).map(([id]) => id);
}

export function recordDerivation(id, correct) {
  change((s) => {
    const e = (s.derivations[id] ||= { tries: 0 });
    e.tries += 1;
    if (correct) e.done = e.done || today();
  });
}

export function recordGrader(id, passed, total, version) {
  change((s) => {
    const e = (s.lessons[id] ||= {});
    e.grader = { passed, total, date: today(), version };
    if (total > 0 && passed === total) { e.grader_done = today(); e.first_passed = e.first_passed || today(); }
    else if (total > 0) delete e.grader_done;
  });
}

export function recordExam(module, score, kind, notes, extra = {}) {
  change((s) => { s.exams.push({ module, kind, score, notes, date: today(), ...extra }); });
}

export const examsOf = (module, state = load()) => state.exams.filter((e) => e.module === module);
export const gateExams = (module, state = load()) =>
  examsOf(module, state).filter((e) => GATE_KINDS.includes(e.kind ?? "oral"));
export const examPassed = (module, state = load()) => gateExams(module, state).some((e) => e.score >= PASS_MARK);

// Where the learner is in each lesson: {lessonId: {k, n, title, off, t}}: the k-th of n
// parts (headings) and the scroll offset after its heading.
const POS_KEY = "gnclab:pos";
export const pos = {
  get(id) { return read(POS_KEY, {})[id] || null; },
  set(id, p) { const all = read(POS_KEY, {}); all[id] = { ...p, t: Date.now() }; write(POS_KEY, all); },
};

// The learner's code, one file per module: {moduleId: {text, t}}.
const CODE_KEY = "gnclab:code";
export const code = {
  get(mid) { return read(CODE_KEY, {})[mid]?.text ?? null; },
  set(mid, text) { const all = read(CODE_KEY, {}); all[mid] = { text, t: Date.now() }; write(CODE_KEY, all); },
  clear(mid) { const all = read(CODE_KEY, {}); delete all[mid]; write(CODE_KEY, all); },
};

// The code that "Start again from the stub" replaced, per module, for Undo. Kept until the next
// start again of that module or the undo. Not in the progress file.
const CODE_UNDO_KEY = "gnclab:undo-code";
export const codeUndo = {
  get(mid) { return read(CODE_UNDO_KEY, {})[mid] ?? null; },
  set(mid, text) { const all = read(CODE_UNDO_KEY, {}); all[mid] = { text, at: Date.now() }; write(CODE_UNDO_KEY, all); },
  clear(mid) { const all = read(CODE_UNDO_KEY, {}); delete all[mid]; write(CODE_UNDO_KEY, all); },
};
