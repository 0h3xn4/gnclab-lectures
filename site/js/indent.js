// Indentation of Python code, without the page (tests/test_code.mjs runs it in Node).

// What Enter types at position `at`: a new line with the indentation that Python needs there.
export function newLine(text, at) {
  const line = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
  const code = line.replace(/#.*$/, "").trimEnd();
  const indent = /^ */.exec(line)[0];
  if (code.endsWith(":")) return `\n${indent}    `;
  if (/^\s*(return|pass|raise|break|continue)\b/.test(code) && !/[([{,\\]$/.test(code)) return `\n${indent.slice(4)}`;
  return `\n${indent}`;
}

// How many spaces Backspace takes away at `at` (0: it is not in the spaces at the start of a line).
export function spacesToDelete(text, at) {
  const line = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
  return line && /^ +$/.test(line) ? (line.length % 4 || 4) : 0;
}
