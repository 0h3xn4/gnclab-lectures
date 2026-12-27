// Save and load all progress as one file. A new .apk build often has to be installed after
// an uninstall (it is signed with a new key), which deletes the app's data: the file keeps it.
// In the Android app the system file picker is used (AcademyFiles bridge); in a browser, a
// download and a file input.
import { el, today, clock } from "./util.js";
import * as store from "./store.js";
import { errorBox } from "./errors.js";

export const FORMAT = "adcs-academy-app-progress";
// Until course version 0.29 the app wrote another name into its files. They load as before.
const OLD = "gnclab", OLD_FORMAT = OLD + "-app-progress";
const EXTRA_KEYS = ["adcs-academy:code", "adcs-academy:speed", "adcs-academy:open", "adcs-academy:pos", "adcs-academy:log"];   // other things worth keeping

export function snapshot() {
  const extra = {};
  for (const k of EXTRA_KEYS) { const v = localStorage.getItem(k); if (v != null) extra[k] = v; }
  return { format: FORMAT, version: 1, saved: new Date().toISOString(), state: store.load(), watch: store.watch.all(), extra };
}

// The code of a workspace file from before: commands and imports with today's name.
const newName = (text) => text
  .replace(new RegExp(`\\b(from|import) ${OLD}\\b`, "g"), "$1 adcs_academy")
  .replace(new RegExp(`\\b${OLD} (?=[a-z])`, "g"), "adcs-academy ")
  .replace(new RegExp(`\\b${OLD}\\.(?=\\w)`, "g"), "adcs_academy.");
function fromOldName(data) {
  const extra = {};
  for (const [k, v] of Object.entries(data.extra || {})) extra[k.replace(OLD + ":", "adcs-academy:")] = v;
  const key = "adcs-academy:code";
  try {
    const code = JSON.parse(extra[key]);
    for (const entry of Object.values(code)) if (typeof entry?.text === "string") entry.text = newName(entry.text);
    extra[key] = JSON.stringify(code);
  } catch { /* no code in the file */ }
  return { ...data, format: FORMAT, extra };
}

// Accepts the app's own file, or a progress/state.json from the course on a computer.
export function restore(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("The file is not a progress file (not JSON)."); }
  if (data?.format === OLD_FORMAT) data = fromOldName(data);
  if (data?.format === FORMAT) {
    if (!data.state || typeof data.state !== "object") throw new Error("The file has no course progress.");
    localStorage.setItem("adcs-academy:state", JSON.stringify(data.state));
    localStorage.setItem("adcs-academy:progress", JSON.stringify(data.watch || {}));
    for (const [k, v] of Object.entries(data.extra || {})) if (EXTRA_KEYS.includes(k)) localStorage.setItem(k, v);
    return "app";
  }
  if (data && typeof data === "object" && "concepts" in data && "lessons" in data) {
    if ((data.version ?? 1) > store.STATE_VERSION) throw new Error("A newer version of the course wrote this state.json.");
    const cur = store.load();
    localStorage.setItem("adcs-academy:state", JSON.stringify({ ...cur, ...data, version: store.STATE_VERSION }));
    return "state.json";
  }
  throw new Error("The file is not an ADCS Academy progress file.");
}

// "Load progress" keeps what it replaced, for Undo, until the next load or the undo.
const UNDO_KEY = "adcs-academy:undo-load";
export function loadWithUndo(text) {
  const before = snapshot();
  const kind = restore(text);                     // throws before any change if the file is wrong
  localStorage.setItem(UNDO_KEY, JSON.stringify({ at: Date.now(), before }));
  return kind;
}
export function undoInfo() { try { return JSON.parse(localStorage.getItem(UNDO_KEY)); } catch { return null; } }
export function undoLoad() {
  const u = undoInfo();
  if (!u?.before) return false;
  const b = u.before;
  localStorage.setItem("adcs-academy:state", JSON.stringify(b.state));
  localStorage.setItem("adcs-academy:progress", JSON.stringify(b.watch || {}));
  for (const k of EXTRA_KEYS) {                   // also remove what the loaded file added
    if (b.extra && k in b.extra) localStorage.setItem(k, b.extra[k]); else localStorage.removeItem(k);
  }
  localStorage.removeItem(UNDO_KEY);
  return true;
}

const native = () => typeof window.AcademyFiles !== "undefined";

function saveFile(name, text) {
  return new Promise((ok, no) => {
    if (native()) {
      window.academyFileResult = (kind, success, msg) => (success ? ok() : no(new Error(msg)));
      window.AcademyFiles.save(name, text);
      return;
    }
    const a = el("a", { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: name });
    document.body.append(a); a.click(); a.remove();
    ok();
  });
}

function openFile() {
  return new Promise((ok, no) => {
    if (native()) {
      window.academyFileResult = (kind, success, text) => (success ? ok(text) : no(new Error(text)));
      window.AcademyFiles.open();
      return;
    }
    const inp = el("input", { type: "file", accept: ".json,application/json" });
    inp.onchange = () => inp.files[0] ? inp.files[0].text().then(ok, no) : no(new Error("cancelled"));
    inp.click();
  });
}

// The "Backup" card on the Progress tab.
let note = "";                                    // survives the redraw after a load or undo
export function card(onRestored) {
  const msg = el("p", { class: "small muted", role: "status" }, note);
  note = "";
  const confirmRow = el("div", { class: "row", hidden: true });
  const save = el("button", { class: "btn" }, "Save progress to a file");
  const load = el("button", { class: "btn" }, "Load progress from a file");
  save.onclick = async () => {
    try { await saveFile(`adcs-academy-progress-${today()}.json`, JSON.stringify(snapshot(), null, 1)); msg.textContent = "Saved."; }
    catch (e) {
      if (e.message === "cancelled") { msg.textContent = ""; return; }
      msg.replaceChildren(errorBox({ what: "Your progress was not saved.", error: e,
        cause: "The file could not be written.", next: "Try again, or choose another folder.", retry: () => save.onclick() }));
    }
  };
  load.onclick = () => { confirmRow.hidden = false; msg.textContent = "Loading replaces the progress on this phone. You can undo it."; };
  confirmRow.append(
    el("button", { class: "btn primary", onclick: async () => {
      confirmRow.hidden = true;
      try {
        const kind = loadWithUndo(await openFile());
        note = msg.textContent = kind === "app" ? "Progress loaded." : "Course progress loaded from state.json.";
        onRestored?.();
      } catch (e) {
        if (e.message === "cancelled") { msg.textContent = ""; return; }
        msg.replaceChildren(errorBox({ what: "Nothing was loaded. Your progress on this phone did not change.", error: e,
          cause: e.message, next: "Choose a file that this app saved (adcs-academy-progress-….json), or progress/state.json from the course." }));
      }
    } }, "Choose the file"),
    el("button", { class: "btn", onclick: () => { confirmRow.hidden = true; msg.textContent = ""; } }, "Cancel"));
  const u = undoInfo();
  const undoRow = u ? el("div", { class: "callout undo" },
    el("p", { class: "small" }, `You loaded a progress file on ${clock(u.at)}. The progress from before is kept.`),
    el("button", { class: "btn", onclick: () => {
      if (undoLoad()) { note = msg.textContent = "The progress from before the load is back."; onRestored?.(); }
    } }, "Undo the load")) : null;
  return el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Backup"),
    el("p", { class: "small muted" }, "Before you install a new version of the app, save your progress to a file. After the install, load it again."),
    el("div", { class: "row" }, save, load), confirmRow, msg, undoRow);
}
