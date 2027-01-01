// Run: node tests/test_backup.mjs. (1) A progress file saved by the app from before course version
// 0.30 (another name in the format, the keys and the code) must load with everything in it.
// (2) A damaged file never leaves progress that the screens cannot read. (3) A full storage
// loses nothing: all parts of a file load, or none.
import assert from "node:assert/strict";

const data = new Map();
let quota = 5e6;
globalThis.localStorage = {
  getItem: (k) => (data.has(k) ? data.get(k) : null),
  setItem: (k, v) => {
    const used = [...data].reduce((n, [q, t]) => n + (q === k ? 0 : t.length), 0);
    if (used + String(v).length > quota) throw new Error("QuotaExceededError");
    data.set(k, String(v));
  },
  removeItem: (k) => data.delete(k),
};
globalThis.window = globalThis;
globalThis.document = { createElement: () => ({}), addEventListener() {} };
const backup = await import("../site/js/backup.js");
const get = (k) => JSON.parse(data.get(`adcs-academy:${k}`));

const OLD = "gnclab";
const code = `"""Check: ${OLD} check m01.L1"""\nfrom ${OLD} import check\nimport ${OLD}.models\nx = ${OLD}.models.J2\nmine = 1\n`;
const file = {
  format: `${OLD}-app-progress`, version: 1, saved: "2026-12-20T10:00:00.000Z",
  state: { version: 2, concepts: { "m01.a": { box: 2, due: "2026-12-27", right: 3, wrong: 1 } }, lessons: { "m01.L1": { read: true } },
    derivations: {}, interview: {}, exams: [] },
  watch: { "m01.L1": { p: 9 } },
  extra: { [`${OLD}:code`]: JSON.stringify({ m01: { text: code, t: 5 } }), [`${OLD}:speed`]: "1.25", other: "x" },
};
assert.equal(backup.loadWithUndo(JSON.stringify(file)), "app");
assert.deepEqual(get("state"), file.state);
assert.deepEqual(get("progress"), file.watch);
assert.equal(get("speed"), 1.25);
assert.equal(get("code").m01.text,
  '"""Check: adcs-academy check m01.L1"""\nfrom adcs_academy import check\nimport adcs_academy.models\nx = adcs_academy.models.J2\nmine = 1\n');
assert.equal(data.has("other"), false);
assert.equal([...data.keys()].some((k) => k.includes(OLD)), false);

// What the app saves now has only the new name, and loads again.
const saved = JSON.stringify(backup.snapshot());
assert.equal(saved.includes(OLD), false);
data.clear();
backup.loadWithUndo(saved);
assert.deepEqual(get("state").lessons, file.state.lessons);
assert.equal(get("code").m01.t, 5);
backup.undoLoad();
assert.equal(data.has("adcs-academy:code"), false);

assert.throws(() => backup.restore('{"format": "something"}'), /not an ADCS Academy progress file/);

// ---------- (2) damaged files ----------
const store = await import("../site/js/store.js");
const state0 = data.get("adcs-academy:state");
const app = (state, rest = {}) => JSON.stringify({ format: backup.FORMAT, version: 1, state, ...rest });
for (const [name, text] of Object.entries({
  "concepts null": app({ version: 2, concepts: null, lessons: { "m01.L1": 5 }, exams: {} }),
  "entries of the wrong kind": app({ version: 2, concepts: { a: 5, b: { box: "2" }, c: { box: 99 } }, derivations: { d: null }, exams: [null, { module: "m01" }, { module: "m01", score: 8 }], goal: 7, reflections: { x: "text" } }),
  "state.json of a computer": JSON.stringify({ concepts: { "m01.a": 1 }, lessons: {}, exams: {} }),
})) {
  backup.restore(text);
  const s = store.load();
  for (const k of ["concepts", "lessons", "derivations", "interview"]) {
    assert.ok(s[k] && typeof s[k] === "object" && !Array.isArray(s[k]), `${name}: ${k}`);
    for (const e of Object.values(s[k])) assert.equal(typeof e, "object", `${name}: entry of ${k}`);
  }
  assert.ok(Array.isArray(s.exams) && s.exams.every((e) => e.module && Number.isFinite(e.score)), `${name}: exams`);
  for (const e of Object.values(s.concepts)) assert.ok(e.box >= 0 && e.box <= 6 && /^\d{4}-/.test(e.due), `${name}: concept`);
  store.dueConcepts(); store.dueDerivations(); store.goalText();
}
for (const bad of [app([]), app({ version: 9, concepts: {} }), app(null), "[]", "{}", "no json"]) assert.throws(() => backup.loadWithUndo(bad));
backup.restore(app({ version: 2 }, { extra: { "adcs-academy:pos": "{broken", "adcs-academy:log": "7", "adcs-academy:speed": "1.5" } }));
assert.equal(data.get("adcs-academy:speed"), "1.5");
assert.equal(data.get("adcs-academy:pos") ?? null, null);

// ---------- (3) full storage ----------
data.clear(); store.forget(); quota = 20000;
backup.restore(state0 ? app(JSON.parse(state0)) : app({ version: 2 }));
const before = new Map(data);
assert.throws(() => backup.loadWithUndo(app({ version: 2 }, { watch: { x: { t: "y".repeat(30000) } } })), /storage/);
assert.deepEqual(data, before, "a file that does not fit changes nothing");
let told = 0;
store.onFull(() => { told++; });
data.set("adcs-academy:undo-load", "u".repeat(8000));
for (let i = 0; i < 400; i++) store.recordConcept(`m01.c${i % 20}`, i % 3 > 0);   // the log alone is over the limit
assert.ok(store.readLog().length > 10 && store.readLog().length < 400, "the older part of the log goes");
assert.equal(data.has("adcs-academy:undo-load"), true);
assert.equal(store.code.set("m02", "z".repeat(9000)), true);
assert.equal(data.has("adcs-academy:undo-load"), false, "the undo copy makes room");
assert.equal(Object.keys(store.load().concepts).length, 20);
assert.equal(told, 0);
assert.equal(store.code.set("m01", "z".repeat(30000)), false);
assert.equal(told, 1, "the learner is told that the code is not saved");
assert.equal(Object.keys(store.load().concepts).length, 20, "progress stays");
console.log("backup: ok");
