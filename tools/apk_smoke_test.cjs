// Drives the debug .apk on an Android emulator through WebView DevTools
// (port 9222 forwarded by tools/apk_emulator_test.sh) and checks that the app
// shows the course, serves every lesson page, renders a lesson with its maths,
// serves every video, plays one, seeks far into it, and loads its subtitles.
// Plain Chrome DevTools Protocol over Node's WebSocket.
// Usage: node tools/apk_smoke_test.cjs <out dir>   (Node 22+)
const { execSync } = require("child_process");
const out = process.argv[2] || "apk-test";
const shot = (name) => { try { execSync(`adb exec-out screencap -p > ${out}/${name}.png`); } catch (e) { console.log("no screenshot:", e.message.split("\n")[0]); } };
const fail = (msg) => { console.error("FAIL:", msg); process.exitCode = 1; };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function connect() {
  for (let i = 0; i < 30; i++) {
    try {
      const pages = await (await fetch("http://127.0.0.1:9222/json")).json();
      const p = pages.find((x) => x.type === "page" && x.url.includes(process.env.GNCLAB_PAGE_MATCH || "gnclab.local"));
      if (p) return p.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(2000);
  }
  throw new Error("no WebView page found on DevTools");
}

(async () => {
  const ws = new WebSocket(await connect());
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let next = 0; const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
  // Evaluate an async function body in the page and return its JSON value.
  const run = (body, timeout = 60000) => new Promise((ok, no) => {
    const id = ++next;
    const t = setTimeout(() => no(new Error(`timeout: ${body.slice(0, 60)}`)), timeout);
    waiting.set(id, (d) => {
      clearTimeout(t);
      if (d.error) return no(new Error(d.error.message));
      if (d.result.exceptionDetails) return no(new Error(JSON.stringify(d.result.exceptionDetails).slice(0, 400)));
      ok(d.result.result.value);
    });
    ws.send(JSON.stringify({ id, method: "Runtime.evaluate",
      params: { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true } }));
  });
  const until = async (cond, timeout = 30000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { if (await run(`return !!(${cond});`)) return true; await sleep(500); }
    throw new Error(`waited too long for: ${cond}`);
  };

  await until(`document.querySelector("#view .card")`, 60000);
  shot("1-learn");

  // Course: every lesson page and project brief is served and has content.
  const course = await run(`const c = await (await fetch("course/course.json")).json();
    const pages = c.modules.flatMap((m) => [...m.lessons.map((l) => l.page), ...(m.project ? [m.project.page] : [])]);
    const bad = [];
    for (const p of pages) {
      const r = await fetch(p);
      const t = r.ok ? await r.text() : "";
      if (!r.ok || !t.includes("<")) bad.push(p + " " + r.status);
    }
    return { modules: c.modules.length, lessons: c.modules.reduce((a, m) => a + m.lessons.length, 0), pages: pages.length, bad };`, 120000);
  console.log(`course: ${course.modules} modules, ${course.lessons} lessons, ${course.pages} pages`);
  if (!course.lessons) fail("no lessons in the app");
  if (course.bad.length) fail(`pages not served: ${course.bad.join(", ")}`);

  await run(`location.hash = "#m01.L1"; return true;`);
  await until(`document.querySelector(".lesson .katex") && document.querySelector(".lesson section")`);
  const lessonCheck = await run(`const imgs = [...document.querySelectorAll(".lesson img")];
    await new Promise((ok) => setTimeout(ok, 1500));
    return { formulas: document.querySelectorAll(".lesson .katex").length, hooks: document.querySelectorAll(".lesson .hook").length,
             images: imgs.length, broken: imgs.filter((i) => i.complete && !i.naturalWidth).length,
             fontOk: document.fonts.check("16px KaTeX_Main") };`);
  console.log("lesson m01.L1:", JSON.stringify(lessonCheck));
  if (!(lessonCheck.formulas > 10)) fail("lesson maths not rendered");
  if (lessonCheck.broken) fail("lesson figures do not load");
  shot("2-lesson");

  // Python in the app: the course's own drill generators and derivation checker.
  const py = await run(`const e = await import("./js/engine.js");
    if (!(await e.available())) return { available: false };
    const t0 = Date.now();
    await e.warmUp();
    const start = (Date.now() - t0) / 1000;
    const st = await e.selftest();
    return { available: true, start, seconds: (Date.now() - t0) / 1000, ...st };`, 900000).catch((e) => ({ exception: String(e) }));
  console.log("python:", JSON.stringify(py));
  if (py.exception || !py.available) fail(`python engine: ${py.exception || "not in the build"}`);
  else {
    if (py.failures.length) fail(`python self-test: ${py.failures.slice(0, 10).join("; ")}`);
    if (!(py.generators > 100 && py.derivations > 50)) fail("python self-test ran too few items");
    if (!(py.exams >= 10)) fail("python self-test: the module exams did not run");
  }

  // Drill UI: a problem appears; a skip shows the answer and the reason.
  await run(`location.hash = "#m01.L2"; return true;`);
  await until(`[...document.querySelectorAll(".hook[data-hook=drill] button")].length`);
  await run(`document.querySelector(".hook[data-hook=drill] button.primary").click(); return true;`);
  await until(`document.querySelector(".drill .prompt")`, 60000);
  await run(`const i = document.querySelector(".drill input.answer"); i.value = "abc"; document.querySelector(".drill .btn.primary").click(); return true;`);
  await until(`/unknown name/.test(document.querySelector(".drill").innerText)`);
  await run(`[...document.querySelectorAll(".drill button")].find((b) => b.textContent === "Skip").click(); return true;`);
  await until(`/Skipped, not scored/.test(document.querySelector(".drill").innerText) && /Why:/.test(document.querySelector(".drill").innerText)`);
  await run(`document.querySelector(".hook[data-hook=drill]").scrollIntoView(); return true;`);
  shot("3-drill");

  // Derivation UI: a wrong result is refused and recorded as a try.
  await run(`const box = document.querySelector(".derive-item"); box.scrollIntoView();
    box.querySelector("input").value = "phi + 12345"; box.querySelector("button").click(); return true;`);
  await until(`/Not equal|Could not read/.test(document.querySelector(".derive-item").innerText)`, 60000);
  const tries = await run(`const s = JSON.parse(localStorage.getItem("gnclab:state")); return Object.values(s.derivations).reduce((a, d) => a + d.tries, 0);`);
  if (tries !== 1) fail(`derivation try not recorded (${tries})`);
  shot("4-derive");

  // Live explorer: sliders appear and a change draws a new figure.
  await run(`location.hash = "#m01.L1"; return true;`);
  await until(`document.querySelector("figure.cell button")`);
  await run(`const b = document.querySelector("figure.cell button"); b.scrollIntoView(); b.click(); return true;`);
  await until(`document.querySelector("figure.cell .controls input[type=range]") && document.querySelector("figure.cell .out img[src^='data:']")`, 300000);
  const before = await run(`return document.querySelector("figure.cell .out img").src.length;`);
  await run(`const r = document.querySelectorAll("figure.cell .controls input[type=range]")[2]; r.value = 150; r.dispatchEvent(new Event("change")); return true;`);
  await until(`document.querySelector("figure.cell .out img").src.length !== ${before}`, 120000);
  await run(`document.querySelector("figure.cell .controls").scrollIntoView(); return true;`);
  shot("5-explorer");

  // Code exercise: the M01 L1 grader runs on the stub (every check fails: not implemented),
  // and the result is recorded.
  await run(`localStorage.removeItem("gnclab:code"); location.hash = "#code/m01/L1"; return true;`);
  await until(`document.querySelector("textarea.code-editor") && document.querySelector("textarea.code-editor").value.includes("def skew")`);
  await run(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Check L1").click(); return true;`);
  await until(`document.querySelector(".results")`, 600000);
  const graded = await run(`const t = document.querySelector(".results").innerText;
    const s = JSON.parse(localStorage.getItem("gnclab:state")).lessons["m01.L1"];
    return { head: t.split("\\n")[0], notImplemented: /not implemented yet/.test(t), grader: s && s.grader };`);
  console.log("grader m01.L1 on the stub:", JSON.stringify(graded));
  if (!/^0 of \d+ checks pass/.test(graded.head) || !graded.notImplemented) fail(`grader did not run as expected: ${graded.head}`);
  if (!graded.grader || graded.grader.passed !== 0 || !(graded.grader.total > 0)) fail("grader result not recorded");
  await run(`document.querySelector(".results").scrollIntoView(); return true;`);
  shot("6-code");

  // A grader that needs python-control (M07 L1) loads it.
  const ctl = await run(`const e = await import("./js/engine.js");
    const c = await (await fetch("course/course.json")).json();
    const m = c.modules.find((x) => x.id === "m07"); const l = m.lessons[0];
    const stub = await (await fetch(m.workspace.stub)).text();
    const r = await e.runGrader(l.id, stub, l.py_needs);
    return { needs: l.py_needs, total: r.total, load_error: r.load_error, first: r.results[0] && r.results[0].message };`, 600000)
    .catch((e) => ({ exception: String(e) }));
  console.log("grader m07.L1 on the stub:", JSON.stringify(ctl));
  if (ctl.exception || ctl.load_error || !(ctl.total > 0)) fail(`m07.L1 grader did not run: ${JSON.stringify(ctl)}`);

  const ids = await run(`const c = await (await fetch("lectures.json")).json();
    return c.modules.flatMap((m) => m.lectures.map((l) => [l.id, l.video]));`);
  console.log(`catalogue: ${ids.length} lectures`);
  if (!ids.length) fail("no lectures in the app");

  // Every video must open and seek to its end (the player asks for byte ranges).
  const bad = await run(`const bad = [];
    for (const [id, src] of ${JSON.stringify(ids)}) {
      const v = document.createElement("video");
      v.muted = true; v.preload = "metadata";
      const once = (ev) => new Promise((ok, no) => {
        v.addEventListener(ev, ok, { once: true });
        v.addEventListener("error", () => no(new Error("media error " + (v.error && v.error.code))), { once: true });
        setTimeout(() => no(new Error(ev + " timeout")), 20000);
      });
      try {
        const meta = once("loadedmetadata"); v.src = src; await meta;
        const sk = once("seeked"); v.currentTime = Math.max(0, v.duration - 5); await sk;
      } catch (e) { bad.push(id + ": " + e.message); }
      v.removeAttribute("src"); v.load();
    }
    return bad;`, 900000);
  if (bad.length) fail(`videos not served correctly: ${bad.join(", ")}`);
  else console.log("all videos open and seek to their end");

  const lec = ids[Math.floor(ids.length / 2)][0];
  await run(`location.hash = "#watch/${lec}"; return true;`);
  await until(`document.getElementById("video").readyState >= 1`);
  const r = await run(`const v = document.getElementById("video");
    v.muted = true;
    await v.play();
    await new Promise((ok) => setTimeout(ok, 4000));
    const played = v.currentTime;
    const target = Math.max(0, v.duration - 90);
    await new Promise((ok, no) => {
      v.addEventListener("seeked", ok, { once: true });
      setTimeout(() => no(new Error("seek timeout")), 20000);
      v.currentTime = target;
    });
    await new Promise((ok) => setTimeout(ok, 4000));
    v.textTracks[0].mode = "showing";
    await new Promise((ok) => setTimeout(ok, 1500));
    const t = document.querySelector("track");
    return { played, target, after: v.currentTime, duration: v.duration, error: v.error && v.error.code,
             trackReady: t ? t.readyState : -1, cues: v.textTracks[0].cues ? v.textTracks[0].cues.length : 0 };`, 90000)
    .catch((e) => ({ exception: String(e) }));
  console.log(`playback ${lec}:`, JSON.stringify(r));
  if (r.exception) fail(r.exception);
  else {
    if (!(r.played > 1)) fail("video did not play");
    if (!(r.after > r.target + 1)) fail("seek did not land, or playback stopped after the seek");
    if (r.error) fail(`media error ${r.error}`);
    if (!(r.cues > 0)) fail("subtitles did not load");
  }
  await run(`document.getElementById("video").pause(); return true;`);
  shot("7-player");
  await run(`location.hash = "#progress"; return true;`);
  await until(`document.querySelector(".tile")`);
  shot("8-progress");
  // Module exam (the course's gnclab.exam): mark the first statement set all true, then
  // "I don't know" to the end; the report names the gaps and the score is recorded.
  await run(`location.hash = "#exam/m01"; return true;`);
  await until(`[...document.querySelectorAll("button")].some((b) => b.textContent === "Start the exam")`);
  await run(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Start the exam").click(); return true;`);
  await until(`document.querySelector(".drill .prompt")`, 120000);
  shot("9-exam");
  let marked = false;
  for (let k = 0; k < 12; k++) {
    await until(`document.querySelector(".drill .prompt") || document.querySelector("table.report")`, 120000);
    if (await run(`return !!document.querySelector("table.report");`)) break;
    if (!marked && await run(`return document.querySelectorAll(".drill .tf").length === 4;`)) {
      await run(`for (const row of document.querySelectorAll(".drill .tf")) row.querySelector("button").click();
        document.querySelector(".drill .btn.primary").click(); return true;`);
      marked = true;
    } else {
      await run(`[...document.querySelectorAll(".drill button")].find((b) => b.textContent === "I don't know").click(); return true;`);
    }
    await sleep(700);
  }
  await until(`document.querySelector("table.report")`, 120000);
  const ex = await run(`const s = JSON.parse(localStorage.getItem("gnclab:state"));
    return { rows: document.querySelectorAll("table.report tbody tr").length, head: document.querySelector("#view h2").textContent, exams: s.exams };`);
  console.log("exam m01:", JSON.stringify(ex), "statement set marked:", marked);
  const score = Number((/Score ([0-9.]+)/.exec(ex.head) || [])[1]);
  if (ex.rows !== 10 || !marked || !(score >= 0 && score <= 1) || !(ex.exams.length === 1 && ex.exams[0].kind === "exam" && ex.exams[0].format === 1))
    fail("module exam did not finish as expected");
  shot("10-exam-report");

  await run(`location.hash = "#practice"; return true;`);
  await until(`document.querySelector("#view .kicker")`);
  shot("11-practice");
  ws.close();
  if (!process.exitCode) console.log("PASS");
})().catch((e) => { fail(e.stack || String(e)); process.exit(1); });
