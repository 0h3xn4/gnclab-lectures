// Save and load all progress as one file. A new .apk build often has to be installed after
// an uninstall (it is signed with a new key), which deletes the app's data: the file keeps it.
// In the Android app the system file picker is used (GnclabFiles bridge); in a browser, a
// download and a file input.
import { el, today } from "./util.js";
import * as store from "./store.js";

export const FORMAT = "gnclab-app-progress";
const EXTRA_KEYS = ["gnclab:code", "gnclab:speed", "gnclab:open", "gnclab:pos"];   // other things worth keeping

export function snapshot() {
  const extra = {};
  for (const k of EXTRA_KEYS) { const v = localStorage.getItem(k); if (v != null) extra[k] = v; }
  return { format: FORMAT, version: 1, saved: new Date().toISOString(), state: store.load(), watch: store.watch.all(), extra };
}

// Accepts the app's own file, or a progress/state.json from gnclab on a computer.
export function restore(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("The file is not a progress file (not JSON)."); }
  if (data?.format === FORMAT) {
    if (!data.state || typeof data.state !== "object") throw new Error("The file has no course progress.");
    localStorage.setItem("gnclab:state", JSON.stringify(data.state));
    localStorage.setItem("gnclab:progress", JSON.stringify(data.watch || {}));
    for (const [k, v] of Object.entries(data.extra || {})) if (EXTRA_KEYS.includes(k)) localStorage.setItem(k, v);
    return "app";
  }
  if (data && typeof data === "object" && "concepts" in data && "lessons" in data) {
    if ((data.version ?? 1) > store.STATE_VERSION) throw new Error("A newer gnclab wrote this state.json.");
    const cur = store.load();
    localStorage.setItem("gnclab:state", JSON.stringify({ ...cur, ...data, version: store.STATE_VERSION }));
    return "state.json";
  }
  throw new Error("The file is not an ADCS Academy or gnclab progress file.");
}

const native = () => typeof window.GnclabFiles !== "undefined";

function saveFile(name, text) {
  return new Promise((ok, no) => {
    if (native()) {
      window.gnclabFileResult = (kind, success, msg) => (success ? ok() : no(new Error(msg)));
      window.GnclabFiles.save(name, text);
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
      window.gnclabFileResult = (kind, success, text) => (success ? ok(text) : no(new Error(text)));
      window.GnclabFiles.open();
      return;
    }
    const inp = el("input", { type: "file", accept: ".json,application/json" });
    inp.onchange = () => inp.files[0] ? inp.files[0].text().then(ok, no) : no(new Error("cancelled"));
    inp.click();
  });
}

// The "Backup" card on the Progress tab.
export function card(onRestored) {
  const msg = el("p", { class: "small muted", role: "status" });
  const confirmRow = el("div", { class: "row", hidden: true });
  const save = el("button", { class: "btn" }, "Save progress to a file");
  const load = el("button", { class: "btn" }, "Load progress from a file");
  save.onclick = async () => {
    try { await saveFile(`adcs-academy-progress-${today()}.json`, JSON.stringify(snapshot(), null, 1)); msg.textContent = "Saved."; }
    catch (e) { msg.textContent = e.message === "cancelled" ? "" : `Not saved: ${e.message}`; }
  };
  load.onclick = () => { confirmRow.hidden = false; msg.textContent = "Loading replaces the progress on this phone."; };
  confirmRow.append(
    el("button", { class: "btn primary", onclick: async () => {
      confirmRow.hidden = true;
      try {
        const kind = restore(await openFile());
        msg.textContent = kind === "app" ? "Progress loaded." : "Course progress loaded from state.json.";
        onRestored?.();
      } catch (e) { msg.textContent = e.message === "cancelled" ? "" : e.message; }
    } }, "Choose the file"),
    el("button", { class: "btn", onclick: () => { confirmRow.hidden = true; msg.textContent = ""; } }, "Cancel"));
  return el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Backup"),
    el("p", { class: "small muted" }, "Before you install a new version of the app, save your progress to a file. After the install, load it again."),
    el("div", { class: "row" }, save, load), confirmRow, msg);
}
