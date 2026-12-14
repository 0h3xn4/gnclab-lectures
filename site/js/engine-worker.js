// Web Worker: runs Pyodide and the course's Python code (course/python.zip, built by
// tools/build_course.py) off the page's thread. Messages: {id, fn, args} -> {id, ok, result|error}.
// Status messages {status: {state, text}} tell the page what is loading.
import { loadPyodide } from "../pyodide/pyodide.mjs";

const BASE = new URL("../", import.meta.url);
const say = (state, text) => postMessage({ status: { state, text } });
let py = null;
let ready = null;
let plotting = null;

async function init() {
  const t0 = Date.now();
  say("starting", "Starting Python…");
  py = await loadPyodide({ indexURL: new URL("pyodide/", BASE).href });
  say("starting", "Loading numpy, scipy and sympy…");
  const want = ["numpy", "scipy", "sympy"];
  await py.loadPackage(want, { messageCallback: () => {}, errorCallback: (m) => console.warn(m) });
  const missing = want.filter((n) => !(n in py.loadedPackages));
  if (missing.length) throw new Error(`these Python packages are missing from the app: ${missing.join(", ")}`);
  say("starting", "Loading the course…");
  const zip = await (await fetch(new URL("course/python.zip", BASE))).arrayBuffer();
  py.unpackArchive(zip, "zip", { extractDir: "/home/pyodide/course" });
  py.runPython(`
import os, sys
sys.path[:0] = ["/home/pyodide/course/pyapp", "/home/pyodide/course/pyshim", "/home/pyodide/course"]
os.environ["MPLBACKEND"] = "Agg"
os.environ["GNCLAB_ROOT"] = "/home/pyodide/course"
import gnclab_app
`);
  say("ready", `Python ready (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}

// Explorer figures need matplotlib: loaded on first use only.
const NEEDS_PLOTS = new Set(["run_cell", "update_explorer"]);

onmessage = async (e) => {
  const { id, fn, args } = e.data;
  try {
    ready ||= init();
    try { await ready; } catch (err) {
      ready = null; py = null;
      say("error", `Python could not start: ${err.message || err}`);
      throw err;
    }
    if (NEEDS_PLOTS.has(fn)) {
      plotting ||= (say("busy", "Loading matplotlib…"), py.loadPackage(["matplotlib"]).then(() => {
        if (!("matplotlib" in py.loadedPackages)) { plotting = null; throw new Error("matplotlib is missing from the app"); }
        say("ready", "Python ready");
      }));
      await plotting;
    }
    if (fn === "ping") { postMessage({ id, ok: true, result: true }); return; }
    py.globals.set("_fn", fn);
    py.globals.set("_args", JSON.stringify(args || []));
    const out = py.runPython(`import json as _json
_json.dumps(getattr(gnclab_app, _fn)(*_json.loads(_args)))`);
    postMessage({ id, ok: true, result: JSON.parse(out) });
  } catch (err) {
    const msg = String(err.message || err);
    postMessage({ id, ok: false, error: msg.split("\n").filter(Boolean).slice(-3).join("\n") });
  }
};
