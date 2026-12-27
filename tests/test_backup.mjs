// Run: node tests/test_backup.mjs. A progress file saved by the app from before course version
// 0.30 (another name in the format, the keys and the code) must load with everything in it.
import assert from "node:assert/strict";

const data = new Map();
globalThis.localStorage = {
  getItem: (k) => (data.has(k) ? data.get(k) : null),
  setItem: (k, v) => data.set(k, String(v)),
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
  state: { version: 2, concepts: { "m01.a": { box: 2 } }, lessons: { "m01.L1": { read: true } } },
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
console.log("backup: ok");
