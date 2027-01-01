// The code editor's help with Python's indentation, and the packages that a learner's code
// imports (site/js/indent.js, site/js/engine.js). Run: node tests/test_code.mjs
import assert from "node:assert/strict";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { newLine, spacesToDelete } = await import("../site/js/indent.js");
const end = (t) => newLine(t, t.length);
assert.equal(end("def f(x):"), "\n    ");
assert.equal(end("def f(x):   # why: because"), "\n    ");
assert.equal(end("    if x:"), "\n        ");
assert.equal(end("    a = 1"), "\n    ");
assert.equal(end("        return a"), "\n    ");
assert.equal(end("    return np.array(["), "\n    ");
assert.equal(end("returned = 1"), "\n");
assert.equal(end(""), "\n");
assert.equal(newLine("def f(x):\n    a = 1\nb", 9), "\n    ");
assert.equal(spacesToDelete("        ", 8), 4);
assert.equal(spacesToDelete("      ", 6), 2);
assert.equal(spacesToDelete("  a", 3), 0);
assert.equal(spacesToDelete("x\n", 2), 0);

const { importsOf } = await import("../site/js/engine.js");
assert.deepEqual(importsOf("import numpy as np\nimport cvxpy as cp\ndef f():\n    from sgp4.api import Satrec\n# import control\nimport controller"), ["cvxpy", "sgp4"]);
console.log("code editor tests: ok");
