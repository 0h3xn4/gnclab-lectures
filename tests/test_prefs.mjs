// Run: node tests/test_prefs.mjs. The settings (site/js/prefs.js): start values, damaged values,
// reset, what the app is told, the first colours (site/js/scheme.js), and the backup file.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const data = new Map();
globalThis.localStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
globalThis.window = globalThis;
const css = new Map();
const root = { dataset: {}, style: { setProperty: (k, v) => css.set(k, v) } };
globalThis.document = { documentElement: root, querySelector: () => null, createElement: () => ({}), addEventListener() {} };
globalThis.dispatchEvent = () => true;

// the app's side (MainActivity.SystemInfo): the phone is light
const told = { theme: "system", awake: null };
globalThis.AcademySystem = { scheme: () => (told.theme === "system" ? "light" : told.theme), setTheme: (t) => { told.theme = t; }, keepAwake: (on) => { told.awake = on; } };
const scheme = () => (0, eval)(readFileSync(new URL("../site/js/scheme.js", import.meta.url), "utf8"));
const KEY = "adcs-academy:settings";
scheme();
const prefs = await import("../site/js/prefs.js");

const START = { theme: "system", text: 100, code: 13, review: 15, awake: false };
assert.deepEqual(prefs.get(), START);
assert.equal(root.dataset.scheme, "light");

// a change works at once and is kept
prefs.set({ theme: "dark", text: 130, code: 15 });
assert.deepEqual(prefs.get(), { ...START, theme: "dark", text: 130, code: 15 });
assert.deepEqual([root.dataset.scheme, told.theme, root.style.fontSize, css.get("--code-fs")], ["dark", "dark", "130%", "15px"]);
window.academyScheme("light");                          // the phone changes its theme: the choice stays
assert.equal(root.dataset.scheme, "dark");

// the next start: right before the first paint, without prefs.js
root.dataset = {}; root.style.fontSize = "";
scheme();
assert.deepEqual([root.dataset.scheme, root.style.fontSize], ["dark", "130%"]);

// the screen stays on only where the learner asked for it
prefs.keepAwake("m01.L1"); assert.equal(told.awake, false);
prefs.set({ awake: true }); assert.equal(told.awake, true);
for (const [hash, on] of [["", false], ["lectures", false], ["settings", false], ["code/m01/L2", true], ["exam/m03", true], ["practice", true], ["m01", false]]) {
  prefs.keepAwake(hash); assert.equal(told.awake, on, hash);
}

// settings travel in the progress file, and a damaged file gives the start values
const backup = await import("../site/js/backup.js");
const file = JSON.stringify(backup.snapshot());
data.clear();
backup.restore(file);
assert.equal(prefs.get().theme, "dark");
for (const bad of ["{", "null", "7", '{"theme":"pink","text":9000,"code":"13","review":-1,"awake":"yes"}']) {
  data.set(KEY, bad);
  assert.deepEqual(prefs.get(), START, bad);
  scheme();
  assert.equal(root.style.fontSize, "", bad);
}

// reset: settings only
prefs.set({ theme: "light", review: 0 });
assert.equal(prefs.get().review, 0);
data.set(prefs.SPEED_KEY, "2"); data.set(prefs.SUBS_KEY, "on"); data.set("adcs-academy:state", "{}");
prefs.reset();
assert.deepEqual(prefs.get(), START);
assert.deepEqual([prefs.speed(), prefs.subtitles(), told.theme, root.style.fontSize, data.has("adcs-academy:state")], ["1", false, "system", "", true]);
data.set(prefs.SPEED_KEY, "99"); assert.equal(prefs.speed(), "1");
console.log("settings: ok");
