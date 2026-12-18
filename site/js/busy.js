// One busy line for the Python engine (Burki's timing rules, UX audit AUX-07):
// - the caller shows its own short text at once (feedback within 0.1 s);
// - from 1 s: this line shows what Python does, with a bar: percent while Python starts
//   (its steps are known), else the time so far;
// - from 10 s: a Stop button. Stopping ends the Python worker; the next call starts it again.
import { el, fmt } from "./util.js";
import * as engine from "./engine.js";
import { TIMING } from "./theme.js";

// replaces: the caller's own short text, hidden while this line shows (no double text).
export function busyLine({ stop = true, replaces = null } = {}) {
  const text = el("span", { class: "busy-text grow" });
  const meta = el("span", { class: "busy-meta muted" });
  const stopBtn = el("button", { class: "btn small-btn", type: "button", hidden: true }, "Stop");
  const bar = el("progress", { class: "busy-bar", max: 100, "aria-label": "Python" });
  const node = el("div", { class: "busy small", role: "status", hidden: true }, el("div", { class: "row" }, text, meta, stopBtn), bar);
  let t0 = 0, tick = null, last = null;
  stopBtn.onclick = () => engine.stop();
  const paint = () => {
    const s = last;
    if (s.state === "error") {
      node.hidden = false; node.classList.add("bad"); bar.hidden = true; stopBtn.hidden = true;
      text.textContent = s.text; meta.textContent = "";
      return;
    }
    const busy = s.state === "starting" || s.state === "busy";
    node.classList.remove("bad"); bar.hidden = false;
    if (!busy) { node.hidden = true; if (replaces) replaces.hidden = false; clearInterval(tick); tick = null; t0 = 0; return; }
    if (!t0) { t0 = Date.now(); tick = setInterval(paint, 500); }
    const dt = Date.now() - t0;
    node.hidden = dt < TIMING.busyIndicator;
    if (replaces) replaces.hidden = !node.hidden;
    text.textContent = s.text;
    if (s.frac != null) { const pc = Math.round(s.frac * 100); bar.value = pc; meta.textContent = `${pc} %`; }
    else { bar.removeAttribute("value"); meta.textContent = fmt(dt / 1000); }
    stopBtn.hidden = !(stop && dt >= TIMING.cancelAfter);
  };
  const unsubscribe = engine.onStatus((s) => { last = s; paint(); });
  const off = () => { unsubscribe(); clearInterval(tick); };
  return { node, off };
}
