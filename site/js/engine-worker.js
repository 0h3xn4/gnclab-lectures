// Web Worker: runs Pyodide and the course's Python code (course/python.zip, built by
// tools/build_course.py) off the page's thread. Messages: {id, fn, args} -> {id, ok, result|error}.
// Status messages {status: {state, text}} tell the page what is loading.
import { loadPyodide } from "../pyodide/pyodide.mjs";

const BASE = new URL("../", import.meta.url);
const say = (state, text, frac = null) => postMessage({ status: { state, text, frac } });
let py = null;
let ready = null;

async function init() {
  const t0 = Date.now();
  // frac: share of the start time done (measured: Python 32 %, packages 39 %, course 29 %)
  say("starting", "Starting Python (step 1 of 3)…", 0);
  const course = fetch(new URL("course/python.zip", BASE)).then((r) => r.arrayBuffer());
  course.catch(() => {});          // reported below, where it is used
  py = await loadPyodide({ indexURL: new URL("pyodide/", BASE).href });
  say("starting", "Loading numpy, scipy and sympy (step 2 of 3)…", 0.32);
  const want = ["numpy", "scipy", "sympy"];
  await py.loadPackage(want, { messageCallback: () => {}, errorCallback: (m) => console.warn(m) });
  const missing = want.filter((n) => !(n in py.loadedPackages));
  if (missing.length) throw new Error(`these Python packages are missing from the app: ${missing.join(", ")}`);
  say("starting", "Loading the course (step 3 of 3)…", 0.71);
  const zip = await course;
  py.unpackArchive(zip, "zip", { extractDir: "/home/pyodide/course" });
  py.runPython(`
import os, sys
sys.path[:0] = ["/home/pyodide/course/pyapp", "/home/pyodide/course/pyshim", "/home/pyodide/course"]
os.environ["MPLBACKEND"] = "Agg"
os.environ["ADCS_ACADEMY_ROOT"] = "/home/pyodide/course"
import academy_app
`);
  extraIndex = await (await fetch(new URL("pyodide/extra/index.json", BASE))).json();
  loadable = ["matplotlib", "pytest", ...Object.keys(IN_PYODIDE), ...Object.keys(extraIndex)];
  py.globals.set("_loadable", JSON.stringify(loadable));
  py.runPython(`academy_app.LOADABLE = set(__import__("json").loads(_loadable))`);
  say("ready", `Python ready (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}

// Extra packages, loaded on first use: matplotlib (explorers), pytest (graders), and the pure
// wheels in pyodide/extra/ (control, sgp4) that some graders need.
// IN_PYODIDE: packages of Pyodide whose name is not the name that Python code imports.
const IN_PYODIDE = { cvxpy: "cvxpy-base" };
const NEEDS = { run_cell: ["matplotlib"], update_explorer: ["matplotlib"], run_grader: ["pytest"], run_own_cell: ["matplotlib"] };
const loading = new Map();
let extraIndex = null;
let loadable = [];

function need(name) {
  if (!loading.has(name)) {
    loading.set(name, (async () => {
      say("busy", `Loading ${name}…`);
      if (name === "control") await need("matplotlib");
      let target = name;
      if (IN_PYODIDE[name]) target = IN_PYODIDE[name];
      else if (!["matplotlib", "pytest"].includes(name)) {
        if (!extraIndex[name]) throw new Error(`${name} is not in this app`);
        target = new URL(`pyodide/${extraIndex[name]}`, BASE).href;
      }
      await py.loadPackage([target], { messageCallback: () => {}, errorCallback: (m) => console.warn(m) });
      if (!target.includes("/") && !(target in py.loadedPackages)) throw new Error(`${name} is missing from the app`);
      say("ready", "Python ready");
    })().catch((e) => { loading.delete(name); throw e; }));
  }
  return loading.get(name);
}

onmessage = async (e) => {
  const { id, fn, args, needs = [] } = e.data;
  try {
    ready ||= init();
    try { await ready; } catch (err) {
      ready = null; py = null;
      say("error", "Python could not start.");
      const e2 = new Error(String(err.message || err));
      e2.startup = true;
      throw e2;
    }
    for (const n of [...(NEEDS[fn] || []), ...needs]) await need(n);
    if (fn === "ping") { postMessage({ id, ok: true, result: true }); return; }
    if (fn !== "run_grader" && fn !== "run_own_cell") say("ready", "Python ready");
    else say("busy", fn === "run_grader" ? "Running the checks…" : "Running your code…");
    py.globals.set("_fn", fn);
    py.globals.set("_args", JSON.stringify(args || []));
    let out;
    for (let tries = 0; ; tries++) {
      try {
        out = py.runPython(`import json as _json
_json.dumps(getattr(academy_app, _fn)(*_json.loads(_args)))`);
        break;
      } catch (err) {
        // Code that imports a package the app loads on first use (e.g. sgp4 in an M04 drill):
        // load it and run the call again.
        const m = /ModuleNotFoundError: No module named '(\w+)/.exec(String(err.message || err));
        if (!m || tries >= 3 || loading.has(m[1]) || !loadable.includes(m[1])) throw err;
        await need(m[1]);
        if (fn === "run_grader" || fn === "run_own_cell") say("busy", fn === "run_grader" ? "Running the checks…" : "Running your code…");
      }
    }
    say("ready", "Python ready");
    postMessage({ id, ok: true, result: JSON.parse(out) });
  } catch (err) {
    const msg = String(err.message || err);
    if (py) say("ready", "Python ready");
    const last = msg.split("\n").filter(Boolean).slice(-3).join("\n");
    postMessage({ id, ok: false, error: err.startup ? `Python could not start: ${last}` : last });
  }
};
