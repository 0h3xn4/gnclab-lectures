// The Python engine: Pyodide in a Web Worker (engine-worker.js) running the course's own code.
// Started on first use. Every call returns a promise.
import { TIMING } from "./theme.js";

let worker = null;
let seq = 0;
const pending = new Map();
const listeners = new Set();
let status = { state: "idle", text: "" };
let availability = null;

// True if this build has Python inside (pyodide/ and course/python.zip).
export function available() {
  availability ||= Promise.all(["pyodide/pyodide-lock.json", "course/python.zip"].map((u) =>
    fetch(u, { method: "HEAD" }).then((r) => r.ok).catch(() => false))).then((oks) => oks.every(Boolean));
  return availability;
}

export function onStatus(fn) { listeners.add(fn); fn(status); return () => listeners.delete(fn); }
const setStatus = (s) => { status = s; for (const fn of listeners) fn(s); };
export const getStatus = () => status;

function start() {
  if (worker) return;
  setStatus({ state: "starting", text: "Starting Python (step 1 of 3)…", frac: 0 });
  worker = new Worker(new URL("./engine-worker.js", import.meta.url), { type: "module" });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.status) { setStatus(m.status); return; }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.ok ? p.ok(m.result) : p.no(new Error(m.error));
  };
  worker.onerror = (e) => {
    setStatus({ state: "error", text: "Python stopped working." });
    const err = new Error(`Python stopped: ${e.message || "worker error"}`);
    err.crashed = true;
    for (const p of pending.values()) p.no(err);
    pending.clear();
    worker = null;
  };
}

export function call(fn, ...args) { return callWith({}, fn, ...args); }

// options.needs: extra packages; options.timeout (ms): stop Python if the call takes longer.
// Stopping means a restart of the worker (the only way to stop a loop in the learner's code).
export function callWith({ needs = [], timeout = 0 }, fn, ...args) {
  start();
  return new Promise((ok, no) => {
    const id = ++seq;
    let timer = null;
    const done = (f) => (v) => { if (timer) clearTimeout(timer); f(v); };
    pending.set(id, { ok: done(ok), no: done(no) });
    if (timeout) {
      timer = setTimeout(() => {
        pending.delete(id);
        stop();
        const err = new Error(`stopped after ${Math.round(timeout / 1000)} s (time limit)`);
        err.timeout = true; err.limit = timeout;
        no(err);
      }, timeout);
    }
    worker.postMessage({ id, fn, args, needs });
  });
}

// Stop Python now. The next call starts it again.
export function stop() {
  if (!worker) return;
  worker.terminate();
  worker = null;
  const err = new Error("Python was stopped");
  err.stopped = true;
  for (const p of pending.values()) p.no(err);
  pending.clear();
  setStatus({ state: "idle", text: "" });
}

export const warmUp = () => call("ping").catch(() => {});
export const problem = (conceptId, seed = null) => call("new_problem", conceptId, seed);
export const answer = (token, text) => call("check_answer", token, text);
export const skip = (token) => call("skip_problem", token);
// Worked examples (DID-06): the step values stay in Python.
export const workedRound = (lessonId, round, seed = null) => call("worked_round", lessonId, round, seed);
export const workedCheck = (token, n, text) => call("worked_check", token, n, text);
export const derive = (id, expr) => call("check_derivation", id, expr);
// Module exams (adcs_academy.exam): the answers stay in Python until examFinish.
export const examStart = (moduleId, state, seed = null) => call("exam_start", moduleId, JSON.stringify(state), seed);
export const examAnswer = (token, n, text) => call("exam_answer", token, n, text);
export const examFinish = (token) => call("exam_finish", token);
export const runCell = (code, before = []) => call("run_cell", code, before);   // before: the cells above it
export const updateExplorer = (token, values) => call("update_explorer", token, values);
export const selftest = () => call("selftest");
export const GRADER_TIMEOUT = TIMING.graderTimeout;
// Packages that the learner's own code imports, beyond those that the lesson needs.
const PACKAGES = /^[ \t]*(?:import|from)[ \t]+(control|cvxpy|matplotlib|sgp4)\b/gm;
export const importsOf = (code) => [...String(code).matchAll(PACKAGES)].map((m) => m[1]);
const withImports = (needs, ...code) => [...new Set([...needs, ...code.flatMap(importsOf)])];
export const runGrader = (lessonId, code, needs = []) =>
  callWith({ needs: withImports(needs, code), timeout: GRADER_TIMEOUT }, "run_grader", lessonId, code);
export const runOwnCell = (moduleId, code, cell, needs = [], before = []) =>
  callWith({ needs: withImports(needs, code, cell), timeout: TIMING.ownCellTimeout }, "run_own_cell", moduleId, code, cell, before);
