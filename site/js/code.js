// Code exercises: the module workspace (the course's stub file) in an editor, and the lesson
// graders run on it in the app's Python, as `adcs-academy check` does. The code stays on the phone.
import { ctx, go, screen } from "./app.js";
import { el, modNo, clock } from "./util.js";
import { confirmDialog } from "./dialog.js";
import { TIMING } from "./theme.js";
import * as store from "./store.js";
import * as engine from "./engine.js";
import { hooks, stepKinds, pageFixups } from "./learn.js";
import { showOutputs, buildControls } from "./practice.js";
import { busyLine } from "./busy.js";
import { errorBox } from "./errors.js";

const stubCache = new Map();
async function stub(mod) {
  if (!stubCache.has(mod.id)) stubCache.set(mod.id, fetch(mod.workspace.stub).then((r) => r.text()));
  return stubCache.get(mod.id);
}
export async function codeOf(mod) { return store.code.get(mod.id) ?? (await stub(mod)); }

const needsOf = (l) => l.py_needs || [];

// ---------- the last check result of each lesson ----------
// Kept on the phone (not in the backup file), so the list of failed checks is still there
// when the learner goes to the lesson to re-read the task and comes back.
const LAST_KEY = "adcs-academy:checks";
const hashOf = (text) => { let h = 5381; for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0; return h; };
const lastAll = () => { try { return JSON.parse(localStorage.getItem(LAST_KEY)) || {}; } catch { return {}; } };
export const lastCheck = (lid) => lastAll()[lid] || null;
function keepCheck(lid, r, code) {
  const all = lastAll();
  all[lid] = { r, at: Date.now(), hash: hashOf(code) };
  localStorage.setItem(LAST_KEY, JSON.stringify(all));
}

// The kept result with a line that says which lesson, when, and if the code changed since.
function lastView(l, last, code) {
  const changed = code != null && hashOf(code) !== last.hash;
  return el("div", { class: "last-check" },
    el("p", { class: "small muted" }, `Last check of Lesson ${l.n}, ${clock(last.at)}${changed ? ". Your code changed since." : "."}`),
    resultView(last.r));
}

// ---------- results ----------
function resultView(r) {
  if (r.error) return el("div", { class: "results" }, el("p", { class: "bad" }, r.error));
  const head = r.load_error
    ? el("p", { class: "bad" }, "The checks did not run.")
    : el("p", { class: r.passed === r.total && r.total ? "ok" : "" },
      `${r.passed} of ${r.total} checks pass${r.passed === r.total && r.total ? ". Lesson done." : "."}`);
  return el("div", { class: "results" }, head,
    el("ul", { class: "checks" }, r.results.map((c) => el("li", { class: c.ok ? "ok" : c.skipped ? "muted" : "bad" },
      el("span", { class: "mark" }, c.ok ? "✓" : c.skipped ? "–" : "✗"),
      el("span", {}, c.title, c.message ? el("pre", { class: "msg" }, c.message) : null)))),
    el("p", { class: "small muted" }, "The checks say what is wrong, not how to fix it."));
}

export async function runChecks(l, mod, box, button) {
  const code = await codeOf(mod);
  if (button) button.disabled = true;
  const status = el("p", { class: "small muted" }, "Running the checks…");
  const busy = busyLine({ replaces: status });
  box.replaceChildren(status, busy.node);
  const off = busy.off;
  try {
    const r = await engine.runGrader(l.id, code, needsOf(l));
    if (!r.load_error) store.recordGrader(l.id, r.passed, r.total, `app ${ctx.course.course_version}`);
    keepCheck(l.id, r, code);
    box.replaceChildren(resultView(r));
    box.scrollIntoView({ block: "start", behavior: "smooth" });   // the result in the upper part, away from the hand
  } catch (e) {
    box.replaceChildren(el("div", { class: "results" }, errorBox({ what: "The checks did not finish.", error: e,
      retry: () => runChecks(l, mod, box, button) })));
  }
  off();
  if (button) button.disabled = false;
}

// ---------- the editor screen: #code/m01 or #code/m01/L3 ----------
export async function editor(mid, ln) {
  const mod = ctx.moduleById.get(mid);
  if (!mod?.workspace) return go(mid || "");
  const v = screen({ title: `M${modNo(mid)} code`, back: ln ? `${mid}.${ln}` : mid });
  const ta = el("textarea", { class: "code-editor", spellcheck: "false", autocapitalize: "off", autocomplete: "off",
    autocorrect: "off", wrap: "off", "aria-label": `Your code: ${mod.workspace.file}` });
  const stubText = await stub(mod);
  ta.value = store.code.get(mid) ?? stubText;
  const saved = el("span", { class: "small muted" });
  let timer = null;
  const save = () => { clearTimeout(timer); timer = null; store.code.set(mid, ta.value); saved.textContent = "Saved on this phone."; };
  ta.addEventListener("input", () => { clearTimeout(timer); saved.textContent = ""; timer = setTimeout(save, TIMING.codeSaveDelay); });
  ctx.cleanup = () => { if (timer) save(); };
  const insert = (text) => {
    ta.focus();
    if (!document.execCommand("insertText", false, text)) {       // keeps undo where it works
      const { selectionStart: a, selectionEnd: b } = ta;
      ta.setRangeText(text, a, b, "end");
      ta.dispatchEvent(new Event("input"));
    }
  };
  ta.addEventListener("keydown", (e) => { if (e.key === "Tab") { e.preventDefault(); insert("    "); } });
  const keys = el("div", { class: "keys", role: "toolbar", "aria-label": "Extra keys" },
    [["⇥", "    "], ["(", "("], [")", ")"], ["[", "["], ["]", "]"], [":", ":"], ["=", "="], ["*", "*"], ["_", "_"], [",", ","], ["#", "#"]]
      .map(([label, text]) => el("button", { class: "key", type: "button", onmousedown: (e) => e.preventDefault(), onclick: () => insert(text) }, label)));
  const box = el("div");
  // the last result: of the lesson the editor was opened for, else the newest of the module
  const kept = mod.lessons.filter((l) => l.code_in_app && lastCheck(l.id)).map((l) => ({ l, last: lastCheck(l.id) }));
  const show = kept.find((x) => `L${x.l.n}` === ln) || kept.sort((a, b) => b.last.at - a.last.at)[0];
  if (show) box.append(lastView(show.l, show.last, ta.value));
  const lessonBtns = mod.lessons.filter((l) => l.code_in_app).map((l) => {
    const b = el("button", { class: `btn ${`L${l.n}` === ln ? "primary" : ""}` }, `Check L${l.n}`);
    b.onclick = () => { if (timer || store.code.get(mid) === null) save(); runChecks(l, mod, box, b); };
    return b;
  });
  const reset = el("button", { class: "btn" }, "Start again from the stub");
  reset.onclick = () => {
    reset.replaceWith(el("span", { class: "row" }, el("span", { class: "small" }, "Replace your code for this module with the stub? You can undo this."),
      el("button", { class: "btn", onclick: () => {
        clearTimeout(timer); timer = null;
        const old = store.code.get(mid) ?? (ta.value !== stubText ? ta.value : null);
        if (old != null) store.codeUndo.set(mid, old);      // kept until the next start again or undo
        store.code.clear(mid); editor(mid, ln);
      } }, "Yes, start again"),
      el("button", { class: "btn", onclick: () => editor(mid, ln) }, "No")));
  };
  const before = store.codeUndo.get(mid);
  const undoRow = before ? el("div", { class: "callout undo", role: "status" },
    el("p", { class: "small" }, `You started again from the stub on ${clock(before.at)}. Your code from before is kept.`),
    el("button", { class: "btn", onclick: async () => {
      if (timer) save();
      const now = store.code.get(mid);
      if (now != null && now !== stubText && !(await confirmDialog({ title: "Bring back your old code?",
        text: "Your old code replaces the code you wrote after you started again.",
        keep: "Keep the code as it is", leave: "Bring back the old code" }))) return;
      store.code.set(mid, before.text); store.codeUndo.clear(mid); editor(mid, ln);
    } }, "Undo: bring back my code")) : null;
  v.append(el("section", { class: "pad" },
    el("p", { class: "small muted" }, `Module ${modNo(mid)}: ${mod.title} · `, el("code", {}, mod.workspace.file)),
    el("p", { class: "small muted" }, "Write the functions of each lesson here. Follow the lesson on which libraries you may use. Your code is saved on this phone and in the progress file."),
    undoRow, keys, ta, el("div", { class: "row" }, saved),
    el("div", { class: "row buttons" }, lessonBtns), box,
    el("div", { class: "row buttons end" }, reset,
      el("button", { class: "btn", onclick: async () => { try { await navigator.clipboard.writeText(ta.value); saved.textContent = "Copied."; } catch { saved.textContent = "Copy is not allowed here."; } } }, "Copy all"))));
  engine.warmUp();
}

// ---------- lesson hooks ----------
function checkHook(node, l, mod) {
  if (!l.code_in_app || !mod.workspace) {
    node.append(el("div", { class: "callout" }, el("strong", {}, "On a computer. "),
      "This exercise builds C code, which needs a C compiler. Run ", el("code", {}, `adcs-academy check ${l.id}`), " there."));
    return;
  }
  const g = store.lesson(l.id).grader;
  const last = lastCheck(l.id);
  const box = el("div");
  if (last) box.append(el("details", { class: "last-box" }, el("summary", {}, "Show the last result"), lastView(l, last, null)));
  const run = el("button", { class: "btn" }, `Check L${l.n}`);   // the same words as in the editor
  run.onclick = () => runChecks(l, mod, box, run);
  node.append(el("div", { class: "callout" },
    el("p", {}, el("strong", {}, "Code exercise. "), `Write the Lesson ${l.n} functions in your Module ${modNo(mod.id)} code, then run the checks.`),
    g ? el("p", { class: `small ${g.passed === g.total ? "ok" : "muted"}` }, `Last run ${g.date}: ${g.passed} of ${g.total} checks pass.`) : null,
    el("div", { class: "row" }, el("button", { class: "btn tonal", onclick: () => go(`code/${mod.id}/L${l.n}`) }, "Open the code editor"), run),
    box));
}

function ownCells(body, l, mod) {
  if (!mod.workspace) return;
  for (const fig of body.querySelectorAll("figure.cell.own")) {
    const cell = fig.querySelector("pre code")?.textContent;
    if (!cell) continue;
    const note = fig.querySelector(".note");
    if (note) note.textContent = "This cell runs your own code from the exercise.";
    const btn = el("button", { class: "btn small-btn" }, "Run it with your code");
    fig.append(btn);
    btn.onclick = async () => {
      btn.disabled = true;
      const out = fig.querySelector(".out");
      const controls = el("div", { class: "controls" });
      const status = el("p", { class: "small muted", role: "status" }, "Running…");
      const busy = busyLine({ replaces: status });
      out.after(busy.node, status, controls);   // sliders below the figure: the finger does not cover it
      const off = () => { busy.off(); busy.node.remove(); };
      try {
        const r = await engine.runOwnCell(mod.id, await codeOf(mod), cell, needsOf(l));
        showOutputs(out, r.outputs);
        status.textContent = "";
        if (r.token) buildControls(controls, r, out, status);
      } catch (e) { status.replaceChildren(errorBox({ what: "Your code did not finish.", error: e, next: e.timeout ? undefined : "Tap Run it again." })); }
      off();
      btn.disabled = false;
      btn.textContent = "Run it again";
    };
  }
}

export function register() {
  hooks.check = checkHook;
  pageFixups.push(ownCells);
  stepKinds.push((l, state) => l.code_in_app
    ? { key: "code", label: "Code", done: !!state.lessons[l.id]?.grader_done } : null);
}
