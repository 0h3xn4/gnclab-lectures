// Progress on this device. Two parts in localStorage:
// - "adcs-academy:progress": lecture watch progress {lectureId: {pos, done, t}} (unchanged from the
//   lectures app, so existing progress stays);
// - "adcs-academy:state": course progress in the shape of the course's progress/state.json (format 2):
//   concepts (Leitner boxes), lessons (read, grader runs), derivations, interview, exams.
//   So the file can move between the app and `adcs-academy` on a computer.
import { today, addDays } from "./util.js";

const WATCH_KEY = "adcs-academy:progress";
const STATE_KEY = "adcs-academy:state";
export const INTERVALS = [0, 1, 3, 7, 16, 35, 80];   // days per Leitner box, as adcs_academy/state.py
export const PASS_MARK = 7.0;
// Exam kinds that open the next module, as adcs_academy/state.py GATE_KINDS: "exam" (the offline
// module exam, here and `adcs-academy exam`), "oral" (optional /examine in Claude Code on a
// computer), "written" (this app's exam before version 0.15 of the course; passes stay).
export const GATE_KINDS = ["exam", "oral", "written"];
export const STATE_VERSION = 2;
// A concept is "learned" when it was answered correctly again on a review day, a day or more
// after the first correct answer: Leitner box 2 or higher (as LEARNED_BOX in adcs_academy/progress.py).
export const LEARNED_BOX = 2;

// A list screen asks for the watch marks of 50 lectures: the text is parsed again only when it changed.
const cache = new Map();
function cached(key, shape) {
  const text = localStorage.getItem(key);
  const c = cache.get(key);
  if (c && c.text === text) return c.value;
  let value;
  try { value = shape(JSON.parse(text)); } catch { value = shape(null); }
  cache.set(key, { text, value });
  return value;
}
const read = (k, dflt) => { try { return JSON.parse(localStorage.getItem(k)) ?? dflt; } catch { return dflt; } };

// Every write goes through put(): a full storage (about 5 MB for the app, or a full phone) must
// not stop a drill or an exam in the middle. First the parts that can go make room: the copy for
// "Undo the load", then the older half of the event log. Returns false if it still does not fit;
// the app then tells the learner (onFull, app.js).
let fullHandler = null;
export const onFull = (fn) => { fullHandler = fn; };
function makeRoom(step) {
  if (step === 0 && localStorage.getItem("adcs-academy:undo-load") != null) localStorage.removeItem("adcs-academy:undo-load");
  if (step === 1) {
    const log = readLog();
    if (log.length > 200) { logCache = log.slice(Math.ceil(log.length / 2)); localStorage.setItem(LOG_KEY, JSON.stringify(logCache)); }
  }
}
export function put(key, text) {
  for (let step = 0; step < 3; step++) {
    try { localStorage.setItem(key, text); return true; } catch { try { makeRoom(step); } catch { /* the next step */ } }
  }
  fullHandler?.();
  return false;
}
const write = (k, v) => put(k, JSON.stringify(v));

// ---------- the shape of saved progress ----------
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isDay = (v) => typeof v === "string" && /^\d{4}-\d\d-\d\d/.test(v);

// Progress with only the entries that the screens can read. A damaged file, or one edited by
// hand, must not leave the app with empty screens. Unknown fields stay: another version may use them.
export function cleanState(data) {
  const s = { ...(isObj(data) ? data : {}) };
  const keep = (v, ok) => Object.fromEntries(Object.entries(isObj(v) ? v : {}).filter(([, e]) => isObj(e) && ok(e)));
  s.version = isNum(s.version) ? s.version : 1;
  s.concepts = keep(s.concepts, (e) => isNum(e.box));
  for (const e of Object.values(s.concepts)) {
    e.box = Math.min(Math.max(0, Math.round(e.box)), INTERVALS.length - 1);
    if (!isDay(e.due)) e.due = today();          // not known: ask it now
    e.right = isNum(e.right) ? e.right : 0; e.wrong = isNum(e.wrong) ? e.wrong : 0;
  }
  s.lessons = keep(s.lessons, () => true);
  for (const e of Object.values(s.lessons)) if ("grader" in e && !isObj(e.grader)) delete e.grader;
  s.derivations = keep(s.derivations, () => true);
  for (const e of Object.values(s.derivations)) {
    e.tries = isNum(e.tries) ? e.tries : 0;
    if ("due" in e && !isDay(e.due)) delete e.due;
  }
  s.interview = isObj(s.interview) ? s.interview : {};
  s.exams = (Array.isArray(s.exams) ? s.exams : []).filter((e) => isObj(e) && typeof e.module === "string" && isNum(e.score));
  if ("goal" in s && !isObj(s.goal)) delete s.goal;
  if ("reflections" in s) s.reflections = keep(s.reflections, (e) => typeof e.text === "string");
  return s;
}

export const watch = {
  all() { return cached(WATCH_KEY, (v) => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, e]) => isObj(e))) : {})); },
  get(id) { return this.all()[id] || {}; },
  set(id, patch) {
    const all = { ...this.all() };
    all[id] = { ...all[id], ...patch, t: Date.now() };
    write(WATCH_KEY, all);
  },
};

export const load = () => cleanState(read(STATE_KEY, null) || { version: STATE_VERSION });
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

// One drill answer: the Leitner rule of adcs_academy/state.py record_concept.
// detail goes into the event log only (DID-23): source, kind, given, seconds.
export function recordConcept(cid, correct, day = today(), detail = {}) {
  let boxBefore = 0, wasDue = true;
  const entry = change((s) => {
    const e = (s.concepts[cid] ||= { box: 0, due: day, right: 0, wrong: 0 });
    boxBefore = e.box; wasDue = e.due <= day;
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
  logEvent("drill", { day, concept: cid, correct: !!correct, box: entry.box, box_before: boxBefore, was_due: wasDue, ...detail });
  return entry;
}

// ---------- event log (DID-23): answers, attempts, time, review results ----------
// "adcs-academy:log": a list of events like the course's progress/log.jsonl, newest last, at most
// LOG_MAX (the oldest go first). It is in the backup file.
export const LOG_KEY = "adcs-academy:log";
export const LOG_MAX = 5000;
// The log can reach 1 MB, and it is read for each screen with the weekly goal: it is parsed once.
let logCache = null;
export function readLog() {
  if (!logCache) {
    const v = read(LOG_KEY, []);
    logCache = Array.isArray(v) ? v.filter(isObj) : [];
  }
  return logCache;
}
export function logEvent(event, fields = {}) {
  const log = readLog();
  log.push({ time: new Date().toISOString(), event, day: today(), ...fields });
  if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX);
  // storage full: the older half goes; if that is not enough, the log waits (it is optional)
  for (let k = 0; k < 2; k++) {
    try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); return; } catch { log.splice(0, Math.ceil(log.length / 2)); }
  }
}
// A backup was loaded: what was read before is old.
export function forget() { logCache = null; cache.clear(); }

export function dueConcepts(day = today()) {
  const c = load().concepts;
  return Object.entries(c).filter(([, e]) => e.due <= day).sort((a, b) => (a[1].due < b[1].due ? -1 : 1)).map(([id]) => id);
}

// Spaced review of derivations (DID-10), the same rule as adcs_academy.state.record_derivation:
// a solved derivation gets a box and a due date; a wrong try after it was solved, or a
// missed exam question, sets it back to box 1. Old entries (no box) wait for the next try.
export function recordDerivation(id, correct, day = today()) {
  change((s) => {
    const e = (s.derivations[id] ||= { tries: 0 });
    e.tries += 1;
    if (correct) {
      e.done = e.done || day;
      if ((e.due || day) <= day) {
        e.box = Math.min((e.box || 0) + 1, INTERVALS.length - 1);
        e.due = addDays(day, INTERVALS[e.box]);
      }
    } else if (e.done) { e.box = 1; e.due = addDays(day, INTERVALS[1]); }
  });
  logEvent("derivation", { day, item: id, correct: !!correct });
}

export function deriveAgain(id, day = today()) {
  change((s) => {
    const e = (s.derivations[id] ||= { tries: 0 });
    e.box = 1; e.due = addDays(day, INTERVALS[1]);
  });
}

export function dueDerivations(day = today()) {
  const d = load().derivations;
  return Object.entries(d).filter(([, e]) => e.due && e.due <= day).sort((a, b) => (a[1].due < b[1].due ? -1 : 1)).map(([id]) => id);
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
const POS_KEY = "adcs-academy:pos";
export const pos = {
  get(id) { return read(POS_KEY, {})[id] || null; },
  set(id, p) { const all = read(POS_KEY, {}); all[id] = { ...p, t: Date.now() }; write(POS_KEY, all); },
};

// The learner's code, one file per module: {moduleId: {text, t}}.
const CODE_KEY = "adcs-academy:code";
export const code = {
  get(mid) { return read(CODE_KEY, {})[mid]?.text ?? null; },
  set(mid, text) { const all = read(CODE_KEY, {}); all[mid] = { text, t: Date.now() }; return write(CODE_KEY, all); },   // false: not saved
  clear(mid) { const all = read(CODE_KEY, {}); delete all[mid]; write(CODE_KEY, all); },
};

// The code that "Start again from the stub" replaced, per module, for Undo. Kept until the next
// start again of that module or the undo. Not in the progress file.
const CODE_UNDO_KEY = "adcs-academy:undo-code";
export const codeUndo = {
  get(mid) { return read(CODE_UNDO_KEY, {})[mid] ?? null; },
  set(mid, text) { const all = read(CODE_UNDO_KEY, {}); all[mid] = { text, at: Date.now() }; write(CODE_UNDO_KEY, all); },
  clear(mid) { const all = read(CODE_UNDO_KEY, {}); delete all[mid]; write(CODE_UNDO_KEY, all); },
};

// ---------- weekly goal (DID-19), the same field as the course's state.json "goal" ----------
export function getGoal(state = load()) { return state.goal?.minutes_per_week || 0; }
export function setGoal(minutes) {
  change((s) => { if (minutes > 0) s.goal = { minutes_per_week: Math.round(minutes), set: today() }; else delete s.goal; });
  logEvent("goal", { minutes_per_week: Math.max(0, Math.round(minutes)) });
}
export function weekStart(day = today()) {
  const [y, m, d] = day.split("-").map(Number);
  const dow = (new Date(y, m - 1, d).getDay() + 6) % 7;   // Monday = 0
  return addDays(day, -dow);
}
// Recorded active minutes since Monday: drill answers, time on lesson pages, exams.
export function minutesThisWeek(day = today(), state = load()) {
  const start = weekStart(day);
  let secs = 0;
  for (const ev of readLog()) {
    if (!ev.day || ev.day < start || ev.day > day) continue;
    if (ev.event === "drill" || ev.event === "page") secs += Math.min(Number(ev.seconds) || 0, 1800);
  }
  for (const e of state.exams || []) if (e.date >= start && e.date <= day) secs += Math.min(Number(e.seconds) || 0, 3 * 3600);
  return Math.floor(secs / 60);
}
export function goalText(state = load()) {
  const goal = getGoal(state), done = minutesThisWeek(today(), state);
  if (!goal) return `This week: ${done} min practised.`;
  return `This week: ${done} of ${goal} min practised. ${done >= goal ? "Goal reached." : `${goal - done} min to go.`}`;
}

// ---------- reflection notes (DID-21), the same field as the course's state.json "reflections" ----------
export function saveReflection(lessonId, text) {
  const t = String(text || "").trim().slice(0, 2000);
  change((s) => {
    s.reflections ||= {};
    if (t) s.reflections[lessonId] = { text: t, date: today() }; else delete s.reflections[lessonId];
  });
  logEvent("reflection", { lesson: lessonId, chars: t.length });
}
