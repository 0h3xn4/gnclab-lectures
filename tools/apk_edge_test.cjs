// Edge-to-edge check on Android 15 (API 35), where the app window reaches under the system
// bars and the camera cutout (UX audit AUX-24). Drives the debug .apk through WebView
// DevTools (port 9222, tools/apk_emulator_test.sh) and checks, in portrait and landscape,
// that the header, the tabs and the content stay clear of the insets.
// Usage: node tools/apk_edge_test.cjs <out dir>   (Node 22+)
const { execSync } = require("child_process");
const out = process.argv[2] || "apk-edge";
const shot = (name) => { try { execSync(`adb exec-out screencap -p > ${out}/${name}.png`); } catch (e) { console.log("no screenshot:", e.message.split("\n")[0]); } };
const fail = (msg) => { console.error("FAIL:", msg); process.exitCode = 1; };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

(async () => {
  let wsUrl = null;
  for (let i = 0; i < 30 && !wsUrl; i++) {
    try {
      const pages = await (await fetch("http://127.0.0.1:9222/json")).json();
      wsUrl = pages.find((x) => x.type === "page" && x.url.includes("adcs-academy.local"))?.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    if (!wsUrl) await sleep(2000);
  }
  if (!wsUrl) throw new Error("no WebView page found on DevTools");
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let next = 0; const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
  const run = (body) => new Promise((ok, no) => {
    const id = ++next;
    waiting.set(id, (d) => d.result?.exceptionDetails ? no(new Error(JSON.stringify(d.result.exceptionDetails).slice(0, 300))) : ok(d.result?.result?.value));
    ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true } }));
  });
  const until = async (cond, timeout = 60000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { if (await run(`return !!(${cond});`)) return; await sleep(500); }
    throw new Error(`waited too long for: ${cond}`);
  };
  await until(`document.querySelector("#view .card")`);

  const CHECK = `const probe = (v) => { const d = document.createElement("div"); d.style.cssText = "position:fixed;visibility:hidden;width:" + v;
      document.body.append(d); const w = d.getBoundingClientRect().width; d.remove(); return w; };
    const ins = { t: probe("var(--inset-t)"), r: probe("var(--inset-r)"), b: probe("var(--inset-b)"), l: probe("var(--inset-l)") };
    const W = innerWidth, H = innerHeight, bad = [];
    const parts = [...document.querySelectorAll(".bar h1, .bar button:not([hidden]), #tabs a:not([hidden]) .ti, #tabs a:not([hidden]) .tl, #view h2, #view .card")]
      .filter((e) => e.getClientRects().length);
    for (const e of parts) {
      const r = e.getBoundingClientRect();
      if (r.width < 2 || r.bottom < 0 || r.top > H) continue;
      if (r.left < ins.l - 1 || r.right > W - ins.r + 1 || (r.top < ins.t - 1 && r.top >= 0 && e.closest(".bar, #tabs")) || (e.closest("#tabs") && r.bottom > H - ins.b + 1))
        bad.push(e.tagName + " " + (e.textContent || e.className.baseVal || "").trim().slice(0, 20) + " at " + [r.left, r.top, r.right, r.bottom].map(Math.round));
    }
    return { ins, W, H, sdkUA: navigator.userAgent.match(/Chrome\\/(\\d+)/)?.[1], bad };`;
  for (const [name, rot] of [["portrait", 0], ["landscape", 1]]) {
    execSync(`adb shell settings put system accelerometer_rotation 0 && adb shell settings put system user_rotation ${rot}`);
    await sleep(3000);
    for (const h of ["", "m01.L1", "progress"]) {
      await run(`location.hash = "#${h}"; return true;`);
      await sleep(1500);
      const r = await run(CHECK);
      console.log(`${name} #${h}:`, JSON.stringify({ ins: r.ins, W: r.W, H: r.H, webview: r.sdkUA }));
      if (name === "portrait" && !(r.ins.t > 0)) fail(`${name}: no top inset under the status bar (${JSON.stringify(r.ins)})`);
      if (r.bad.length) fail(`${name} #${h}: under a system bar or the cutout: ${r.bad.slice(0, 5).join("; ")}`);
      shot(`edge-${name}-${h || "learn"}`.replace(/\W/g, "_"));
    }
  }
  execSync("adb shell settings put system user_rotation 0");
  ws.close();
  if (!process.exitCode) console.log("PASS");
})().catch((e) => { fail(e.stack || String(e)); process.exit(1); });
