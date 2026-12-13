// Render TeX to HTML at build time, so the app needs only KaTeX's CSS and fonts.
// stdin: JSON [{"tex": "...", "display": true|false}, ...]
// stdout: JSON ["<span class=katex>...", ...]. Errors: listed on stderr, exit code 1.
const katex = require("katex");
let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  const items = JSON.parse(input);
  const errors = [];
  const out = items.map(({ tex, display }, i) => {
    try {
      return katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: "ignore" });
    } catch (e) {
      errors.push(`#${i} ${JSON.stringify(tex.slice(0, 80))}: ${e.message}`);
      return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: "ignore" });
    }
  });
  process.stdout.write(JSON.stringify(out));
  if (errors.length) { console.error(errors.join("\n")); process.exitCode = 1; }
});
