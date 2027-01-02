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
      const p = pages.find((x) => x.type === "page" && x.url.includes(process.env.ADCS_ACADEMY_PAGE_MATCH || "adcs-academy.local"));
      if (p) return p.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(2000);
  }
  throw new Error("no WebView page found on DevTools");
}

(async () => {
  let ws, next = 0; const waiting = new Map();
  // (Re)connect to the app's page: a font-size change restarts the Activity and its WebView.
  const attach = async () => {
    ws = new WebSocket(await connect());
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
  };
  await attach();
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
      // userGesture: a click made here counts as the learner's tap. Without it, Chromium
      // skips history entries that a page added without a tap, and Back would leave the app.
      params: { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true, userGesture: true } }));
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
  // Parts that scroll sideways take the keyboard focus (WCAG 2.1.1, course validation VAL-06).
  const wide = await run(`const w = [...document.querySelectorAll("#view pre, #view table, #view .katex-display")]
    .filter((e) => e.scrollWidth > e.clientWidth + 1 && !e.querySelector("a, button, input, select"));
    return { wide: w.length, noFocus: w.filter((e) => e.tabIndex < 0).length };`);
  console.log("wide parts:", JSON.stringify(wide));
  if (wide.noFocus) fail(`${wide.noFocus} wide parts cannot take the keyboard focus`);

  // Place in the lesson (UX audit AUX-10): saved while scrolling, the same place after a
  // restart, and a recap with "Continue there" on a normal visit.
  const H3 = `[...document.querySelectorAll(".lesson h3")][2]`;
  await run(`scrollTo(0, ${H3}.getBoundingClientRect().top + scrollY - 40); return true;`);
  await sleep(1200);
  const placeBefore = await run(`return Math.round(${H3}.getBoundingClientRect().top);`);
  await run(`setTimeout(() => location.reload(), 100); return true;`);
  await sleep(1500);
  await until(`document.querySelector(".lesson h3") && document.getElementById("where") && !document.getElementById("where").hidden`, 30000);
  await sleep(2500);
  const placeAfter = await run(`return Math.round(${H3}.getBoundingClientRect().top);`);
  if (Math.abs(placeAfter - placeBefore) > 30) fail(`lesson place not restored after a restart: ${placeBefore} -> ${placeAfter}`);
  await run(`location.hash = "#m01"; return true;`);
  await sleep(800);
  await run(`location.hash = "#m01.L1"; return true;`);
  await until(`document.querySelector(".recap button")`);
  await run(`document.querySelector(".recap button").click(); return true;`);
  await sleep(800);
  const placeJump = await run(`return Math.round(${H3}.getBoundingClientRect().top);`);
  if (Math.abs(placeJump - placeBefore) > 30) fail(`"Continue there" did not go to the place: ${placeBefore} -> ${placeJump}`);
  console.log(`lesson place: ${placeBefore} / after restart ${placeAfter} / continue ${placeJump}`);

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
  await run(`document.querySelector(".hook[data-hook=drill] button.tonal").click(); return true;`);
  await until(`document.querySelector(".drill .prompt")`, 60000);
  await run(`const i = document.querySelector(".drill input.answer"); i.value = "abc"; document.querySelector(".drill .btn.primary").click(); return true;`);
  await until(`/unknown name/.test(document.querySelector(".drill").innerText)`);
  // `hidden` hides (2026-12-31: a button style won over it, so each drill showed Check, Skip and Next at once)
  const shown = await run(`return [...document.querySelectorAll(".drill .buttons button")].filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.textContent.trim());`);
  if (shown.join() !== "Check,Skip") fail(`a drill with an open problem shows the buttons ${shown.join(", ")}`);
  // Record every scroll from here on, and who asked for it, so that a failure of the check
  // below names the cause. It failed now and then on the same code (2026-12-19, twice on
  // 2026-12-27): once the page ended at its very bottom, once the buttons were under the tab bar.
  await run(`const log = window.__scrolls = [], t0 = performance.now(), now = () => Math.round(performance.now() - t0);
    const who = () => (new Error().stack || "").split("\\n").slice(3, 5).map((l) => l.trim().replace(/^at /, "").replace(/https?:\\/\\/[^/]+\\//, "")).join(" < ");
    const note = (what, extra = {}) => log.length < 80 && log.push({ t: now(), what, y: Math.round(scrollY), ih: innerHeight,
      vv: visualViewport ? Math.round(visualViewport.height) : null, page: document.documentElement.scrollHeight,
      focus: document.activeElement?.tagName, ...extra });
    addEventListener("scroll", () => note("scroll"), { passive: true });
    addEventListener("resize", () => note("resize"));
    visualViewport?.addEventListener("resize", () => note("vv-resize"));
    for (const [obj, name] of [[window, "scrollTo"], [window, "scrollBy"], [Element.prototype, "scrollIntoView"], [HTMLElement.prototype, "focus"]]) {
      const orig = obj[name];
      obj[name] = function (...a) { note(name, { arg: JSON.stringify(a[0] ?? null)?.slice(0, 60), el: this instanceof Element ? (this.className || this.tagName).toString().slice(0, 30) : undefined, by: who() }); return orig.apply(this, a); };
    }
    return true;`);
  await run(`[...document.querySelectorAll(".drill button")].find((b) => b.textContent === "Skip").click(); return true;`);
  await until(`/Skipped, not scored/.test(document.querySelector(".drill").innerText) && /Why:/.test(document.querySelector(".drill").innerText)`);
  // Feedback away from the hand (UX audit AUX-08): the result is above the buttons and in view,
  // once the page has settled (the keyboard may still be closing). The scroll details help
  // find the cause if it fails.
  // (plain numbers: a DOMRect comes back from DevTools as {})
  const feedback = () => run(`const g = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
    return { result: g(".drill .result"), buttons: g(".drill .buttons").top, tabs: g("#tabs").top, bar: g(".bar").bottom,
             scrollY, innerHeight, viewport: visualViewport ? [visualViewport.height, visualViewport.offsetTop] : null,
             page: document.documentElement.scrollHeight, focus: document.activeElement?.tagName };`);
  const inView = (fb) => fb.result.bottom <= fb.buttons + 1 && fb.result.top >= fb.bar - 1 && fb.result.bottom <= fb.tabs + 1;
  const seen = [];
  for (let t = 0; t < 10; t++) { await sleep(300); seen.push(await feedback()); if (inView(seen.at(-1))) break; }
  // ... also when the page gets longer just after the answer (a figure or a font arrives late)
  const late = await run(`const { keepInView } = await import("./js/util.js"), r = document.querySelector(".drill .result");
    const more = Object.assign(document.createElement("div"), { style: "height:60px" });
    keepInView(r, document.querySelector(".drill .buttons"), 1500);
    await new Promise((ok) => setTimeout(ok, 200)); r.append(more); await new Promise((ok) => setTimeout(ok, 300));
    const b = document.querySelector(".drill .buttons").getBoundingClientRect().bottom, tabs = document.querySelector("#tabs").getBoundingClientRect().top;
    more.remove(); return { bottom: b, tabs };`);
  if (late.bottom > late.tabs + 1) fail(`drill buttons left the screen when the page grew: ${JSON.stringify(late)}`);
  if (!inView(seen.at(-1))) {
    fail(`drill feedback not above the buttons or not in view: ${JSON.stringify(seen.at(-1))}; first ${JSON.stringify(seen[0])}`);
    console.error("scrolls since Skip:", JSON.stringify(await run(`return window.__scrolls;`), null, 1));
  }
  shot("3-drill");

  // Derivation UI: a wrong result is refused and recorded as a try.
  await run(`const box = document.querySelector(".derive-item"); box.scrollIntoView();
    box.querySelector("input").value = "phi + 12345"; box.querySelector("button").click(); return true;`);
  await until(`/Not equal|Could not read/.test(document.querySelector(".derive-item").innerText)`, 60000);
  const tries = await run(`const s = JSON.parse(localStorage.getItem("adcs-academy:state")); return Object.values(s.derivations).reduce((a, d) => a + d.tries, 0);`);
  if (tries !== 1) fail(`derivation try not recorded (${tries})`);
  shot("4-derive");

  // Live explorer: sliders appear, and moving one draws a new figure while it moves
  // ("input" events only, no "change": the finger has not lifted yet).
  await run(`location.hash = "#m01.L1"; return true;`);
  await until(`document.querySelector("figure.cell button")`);
  await run(`const b = document.querySelector("figure.cell button"); b.scrollIntoView(); b.click(); return true;`);
  await until(`document.querySelector("figure.cell .controls input[type=range]") && document.querySelector("figure.cell .out img[src^='data:']")`, 300000);
  const before = await run(`return document.querySelector("figure.cell .out img").src.length;`);
  const rowAt = `return Math.round(document.querySelector("figure.cell .controls").getBoundingClientRect().top + scrollY);`;
  const rowBefore = await run(rowAt);
  await run(`const r = document.querySelectorAll("figure.cell .controls input[type=range]")[2]; r.value = 150; r.dispatchEvent(new Event("input")); return true;`);
  await until(`document.querySelector("figure.cell .out img").src.length !== ${before}`, 120000);
  // the new figure has the old one's size: the sliders do not move under the finger
  if ((await run(rowAt)) !== rowBefore) fail("explorer sliders moved when the figure was redrawn");
  if (!(await run(`const f = document.querySelector("figure.cell .controls").closest("figure");
    return f.querySelector(".out").getBoundingClientRect().bottom <= f.querySelector(".controls").getBoundingClientRect().top + 1;`))) fail("explorer sliders are not below the figure");
  await run(`document.querySelector("figure.cell .controls").scrollIntoView(); return true;`);
  shot("5-explorer");

  // Code exercise: the M01 L1 grader runs on the stub (every check fails: not implemented),
  // and the result is recorded.
  await run(`localStorage.removeItem("adcs-academy:code"); location.hash = "#code/m01/L1"; return true;`);
  await until(`document.querySelector("textarea.code-editor") && document.querySelector("textarea.code-editor").value.includes("def skew")`);
  await run(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Check L1").click(); return true;`);
  await until(`document.querySelector(".results")`, 600000);
  const graded = await run(`const t = document.querySelector(".results").innerText;
    const s = JSON.parse(localStorage.getItem("adcs-academy:state")).lessons["m01.L1"];
    return { head: t.split("\\n")[0], notImplemented: /not implemented yet/.test(t), grader: s && s.grader };`);
  console.log("grader m01.L1 on the stub:", JSON.stringify(graded));
  if (!/^0 of \d+ checks pass/.test(graded.head) || !graded.notImplemented) fail(`grader did not run as expected: ${graded.head}`);
  if (!graded.grader || graded.grader.passed !== 0 || !(graded.grader.total > 0)) fail("grader result not recorded");
  await run(`document.querySelector(".results").scrollIntoView(); return true;`);
  shot("6-code");
  // The result stays (UX audit AUX-12): away to the lesson and back, the list is shown again.
  await run(`location.hash = "#m01.L1"; return true;`);
  await sleep(1000);
  await run(`location.hash = "#code/m01/L1"; return true;`);
  await until(`document.querySelector(".last-check .checks li")`);

  // A check run that never ends (UX audit AUX-07): from 1 s a busy line with the time so
  // far, from 10 s a Stop button that ends it.
  await run(`localStorage.setItem("adcs-academy:code", JSON.stringify({ m01: { text: "while True:\\n    pass\\n", t: 1 } }));
    location.hash = "#m01"; return true;`);
  await sleep(500);
  await run(`location.hash = "#code/m01/L1"; return true;`);
  await until(`document.querySelector("textarea.code-editor") && /while True/.test(document.querySelector("textarea.code-editor").value)`);
  await run(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Check L1").click(); return true;`);
  await until(`document.querySelector(".busy") && !document.querySelector(".busy").hidden && /\\d:\\d\\d/.test(document.querySelector(".busy-meta").textContent)`, 30000);
  await until(`!document.querySelector(".busy button").hidden`, 30000);
  shot("6b-check-stop");
  await run(`document.querySelector(".busy button").click(); return true;`);
  // the error says what happened and offers Try again (UX audit AUX-14)
  await until(`/stopped/i.test(document.querySelector(".results .error-box")?.innerText || "") && document.querySelector(".results .error-box button")`, 30000);
  console.log("check run: busy line and Stop ok");
  // Undo (UX audit AUX-13): "Start again from the stub" keeps the old code; Undo brings it back.
  const byText = (t) => `[...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(t)})`;
  await run(`${byText("Start again from the stub")}.click(); return true;`);
  await until(`${byText("Yes, start again")}`);
  await run(`${byText("Yes, start again")}.click(); return true;`);
  await until(`document.querySelector("textarea.code-editor")?.value.includes("def skew") && ${byText("Undo: bring back my code")}`);
  await run(`${byText("Undo: bring back my code")}.click(); return true;`);
  await until(`/while True/.test(document.querySelector("textarea.code-editor")?.value || "") && !${byText("Undo: bring back my code")}`);
  await run(`localStorage.removeItem("adcs-academy:code"); localStorage.removeItem("adcs-academy:undo-code"); return true;`);
  console.log("start again and undo: ok");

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

  // Everything else in Python that a lesson offers: each "See it" cell runs without an error, and
  // each check runs on the stub, where the only message is "not implemented yet".
  const all = await run(`const e = await import("./js/engine.js"), { cellsBefore } = await import("./js/practice.js");
    const c = await (await fetch("course/course.json")).json(), bad = []; let cells = 0, checks = 0;
    for (const m of c.modules) {
      const stub = m.workspace && await (await fetch(m.workspace.stub)).text();
      for (const l of m.lessons) {
        const body = new DOMParser().parseFromString(await (await fetch(l.page)).text(), "text/html").body;
        for (const fig of body.querySelectorAll("figure.cell:not(.own)")) {
          const r = await e.runCell(fig.querySelector("pre code").textContent, cellsBefore(body, fig)).catch((x) => ({ outputs: [{ type: "error", text: String(x.message).slice(-200) }] }));
          cells++;
          for (const o of r.outputs) if (o.type === "error") bad.push(l.id + " cell: " + o.text.slice(0, 200));
        }
        if (!l.code_in_app) continue;
        const r = await e.runGrader(l.id, stub, l.py_needs).catch((x) => ({ results: [{ title: "-", message: String(x.message).slice(-200) }], load_error: true }));
        checks++;
        if (r.load_error) bad.push(l.id + " checks do not load: " + (r.results[0]?.message || "").slice(0, 300));
        else for (const x of r.results) if (!x.ok && !x.skipped && !/not implemented yet/.test(x.message)) bad.push(l.id + " " + x.title + ": " + x.message.slice(0, 200));
      }
    }
    return { cells, checks, bad };`, 900000).catch((e) => ({ exception: String(e) }));
  console.log("see-it cells and checks:", JSON.stringify(all));
  if (all.exception || all.bad.length || !(all.cells > 30 && all.checks >= 40)) fail("a cell or a check does not run in the app");
  // The convex optimisation of M09 L3: the solver is there and solves.
  const cvx = await run(`const e = await import("./js/engine.js"), t0 = Date.now();
    const r = await e.runCell("import cvxpy as cp\\nx = cp.Variable(2)\\np = cp.Problem(cp.Minimize(cp.sum(x)), [cp.norm(x - 3) <= 1])\\np.solve(solver=cp.CLARABEL)\\nprint(round(float(p.value), 3))\\nfrom graders.m09 import _support as s\\nprint(s.ref_pdg_fuel(s.MARS, 50.0, 30) > 0)");
    return { out: r.outputs.map((o) => o.text).join(" "), ms: Date.now() - t0 };`, 300000).catch((e) => ({ exception: String(e) }));
  console.log("cvxpy:", JSON.stringify(cvx));
  if (!/^4\.586\s+True/.test(cvx.out || "")) fail(`cvxpy does not solve in the app: ${JSON.stringify(cvx)}`);

  const ids = await run(`const c = await (await fetch("lectures.json")).json();
    return c.modules.flatMap((m) => m.lectures.map((l) => [l.id, l.video]));`);
  console.log(`catalogue: ${ids.length} lectures`);
  if (!ids.length) fail("no lectures in the app");

  // Does the app keep the screen on? The flags of its window; wait for them, the emulator can be slow under load.
  // Chromium itself keeps the screen on while DevTools is attached (RequestWakeLock in its
  // render_frame_devtools_agent_host.cc), so disconnect first: then only the app and its page count.
  const flags = () => execSync("adb shell dumpsys window windows").toString().split(/Window #\d+ /)
    .filter((w) => /^Window\{[^}]*academy\.adcs\.app/.test(w)).map((w) => (w.match(/^\s*fl=.*$/m) || ["no fl= line"])[0].trim()).join(" | ");
  let windowFlags = "";
  const awake = async (want) => {
    await new Promise((ok) => { ws.onclose = ok; ws.close(); });
    await sleep(1000);
    for (let k = 0; k < 10; k++) { windowFlags = flags(); if (windowFlags && /KEEP_SCREEN_ON/.test(windowFlags) === want) break; await sleep(1000); }
    await attach();
    return !!windowFlags && /KEEP_SCREEN_ON/.test(windowFlags) === want;
  };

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
  if (!await awake(false)) fail("the screen stays on after a video was closed: " + windowFlags);
  shot("8-progress");

  // Layout (visual audit 2026-12-15): on each screen nothing leaves the screen to the right
  // (except inside scroll boxes), every tap target is 48 dp, and sticky parts start below
  // the header.
  const LAYOUT = `const vw = document.documentElement.clientWidth, out = [];
    const scrolls = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement)
      if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowX)) return true; return false; };
    for (const e of document.querySelectorAll("#view *, .bar *")) {
      const r = e.getBoundingClientRect();
      if (r.width && r.right > vw + 1 && !scrolls(e)) out.push(e.tagName + "." + e.className + " " + (e.textContent || "").trim().slice(0, 30));
    }
    if (/^#?(learn|lectures|practice|exams|progress)?$/.test(location.hash) && getComputedStyle(document.getElementById("back")).display !== "none")
      out.push("a top screen shows the back button");
    // touch targets (UX audit AUX-03): 48 x 48 dp; inline text links and checkboxes inside a
    // 48 px label are exempt; the extra keys are 8 dp apart
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
    const inline = (e) => e.tagName === "A" && e.closest(".lesson p, .lesson li, .lesson td, table.report td, .callout p");
    for (const e of document.querySelectorAll("#view button, #view a[href], #view input, #view select, #view summary, .bar button, #tabs a")) {
      if (!vis(e) || inline(e) || (e.type === "checkbox" && e.closest("label")) || e.closest(".lesson pre")) continue;
      const r = e.getBoundingClientRect();
      if (r.width < 47.5 || r.height < 47.5) out.push("target " + e.tagName + " " + (e.getAttribute("aria-label") || e.textContent).trim().slice(0, 20) + " " + Math.round(r.width) + "x" + Math.round(r.height));
    }
    // screen readers (UX audit AUX-11): the title has the focus, one tab is "current",
    // progress bars are progress bars
    if (document.activeElement.id !== "heading") out.push("focus is not on the screen title but on " + document.activeElement.tagName);
    if (document.querySelectorAll('#tabs a[aria-current="page"]').length !== (location.hash === "#settings" ? 0 : 1)) out.push("no selected tab for screen readers");
    if ([...document.querySelectorAll(".bar-prog")].some((b) => b.getAttribute("role") !== "progressbar" || b.getAttribute("aria-valuenow") === null)) out.push("progress bar without role or value");
    const keys = [...document.querySelectorAll(".keys .key")].map((k) => k.getBoundingClientRect());
    for (let i = 1; i < keys.length; i++) if (keys[i].left - keys[i - 1].right < 7.5) { out.push("extra keys closer than 8 dp"); break; }
    // no stray "null" or "undefined" (a DOM append() of a missing part writes it as text)
    const tw = document.createTreeWalker(document.getElementById("view"), NodeFilter.SHOW_TEXT);
    for (let n; (n = tw.nextNode());) if (/^(null|undefined|NaN)$/.test(n.textContent.trim()) && !n.parentElement.closest("pre, code, .katex")) { out.push("text shows " + n.textContent.trim()); break; }
    const barBottom = document.querySelector(".bar").getBoundingClientRect().bottom;
    for (const e of document.querySelectorAll(".video-wrap, .keys")) {
      const top = parseFloat(getComputedStyle(e).top);
      if (getComputedStyle(e).position === "sticky" && top < barBottom - 1) out.push(e.className + " sticks under the header");
    }
    return out;`;
  const hw = ids.map(([id]) => id).filter((id) => id.startsWith("h01.")).slice(0, 1).map((id) => `watch/${id}`);   // a hardware video
  const pages = [...hw, ...await run(`return Object.keys(JSON.parse(await (await fetch("course/course.json")).text()).about || {}).map((n) => "about/" + n);`)];
  for (const h of ["", "m01", "m01.L1", "m03.L2", `watch/${lec}`, "lectures", "progress", "exams", "exam/m01", "code/m01/L1", "practice", "settings", ...pages]) {
    await run(`location.hash = "#${h}"; return true;`);
    await sleep(1500);
    const bad = await run(LAYOUT);
    if (bad.length) fail(`layout of #${h}: ${bad.slice(0, 5).join("; ")}`);
  }
  console.log(`layout: checked ${12 + pages.length} screens`);

  // Light and dark (UX audit AUX-09): the page follows the phone's dark-theme setting at
  // once, without a restart (uiMode is in configChanges; the app calls academyScheme).
  const night0 = /yes/.test(execSync("adb shell cmd uimode night").toString()) ? "yes" : "no";
  for (const [mode, scheme, bg] of [["yes", "dark", "rgb(17, 19, 24)"], ["no", "light", "rgb(243, 244, 249)"]]) {
    execSync(`adb shell cmd uimode night ${mode}`);
    await sleep(2500);                    // same page: a restart would break this connection
    const got = await run(`return [typeof AcademySystem, document.documentElement.dataset.scheme, getComputedStyle(document.body).backgroundColor];`);
    if (got[0] !== "object" || got[1] !== scheme || got[2] !== bg) fail(`night mode ${mode}: page shows ${JSON.stringify(got)}, wanted ${scheme} ${bg}`);
    shot(`9-scheme-${scheme}`);
  }
  // Settings: a chosen theme wins over the phone's, in the page and in the app itself (system
  // bars, colour before the page is there), and the other settings reach the app.
  execSync("adb shell cmd uimode night yes");
  await sleep(1500);
  await run(`location.hash = "#settings"; return true;`);
  await until(`document.querySelector('input[name="theme"][value="light"]')`);
  if (!await awake(false)) fail("settings: the screen stays on before the setting is on: " + windowFlags);
  const chosen = await run(`const app = AcademySystem; window.__awake = [];    // what the page tells the app, for the message below
    window.AcademySystem = { scheme: () => app.scheme(), insets: () => app.insets(), setTheme: (t) => app.setTheme(t), version: () => app.version(),
      keepAwake: (on) => { window.__awake.push(location.hash + " " + on); app.keepAwake(on); } };
    const click = (s) => document.querySelector(s).click();
    const pick = (s, v) => { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event("change")); };
    click('input[name="theme"][value="light"]'); pick("#set-text", "115"); pick("#set-code", "15"); click("#set-awake");
    location.hash = "#code/m01/L1";
    await new Promise((ok) => setTimeout(ok, 2500));
    return [document.documentElement.dataset.scheme, AcademySystem.scheme(), getComputedStyle(document.body).fontSize,
      getComputedStyle(document.querySelector(".code-editor")).fontSize, AcademySystem.version() !== ""];`);
  if (JSON.stringify(chosen) !== '["light","light","18.4px","15px",true]') fail(`settings: page shows ${JSON.stringify(chosen)}`);
  if (!await awake(true)) fail("settings: the screen does not stay on in the code editor: " + windowFlags);
  shot("9-settings-light-on-dark-phone");
  await run(`location.hash = "#lectures"; return true;`);
  if (!await awake(false)) fail("settings: the screen stays on in the list of lectures too: " + windowFlags + " " + JSON.stringify(await run("return window.__awake;")));
  await run(`location.hash = "#settings"; return true;`);
  await until(`document.querySelector("#set-reset")`);
  shot("9-settings");
  const back = await run(`document.querySelector("#set-reset").click(); await new Promise((ok) => setTimeout(ok, 500));
    return [document.documentElement.dataset.scheme, AcademySystem.scheme(), getComputedStyle(document.body).fontSize];`);
  if (JSON.stringify(back) !== '["dark","dark","16px"]') fail(`settings: after a reset the page shows ${JSON.stringify(back)}`);
  execSync(`adb shell cmd uimode night ${night0}`);
  await sleep(1500);
  console.log("light and dark, settings: ok");

  // Landscape: the player fits between the header and the tab bar (its controls stay visible).
  execSync("adb shell settings put system accelerometer_rotation 0 && adb shell settings put system user_rotation 1");
  await sleep(3000);
  await run(`location.hash = "#watch/${lec}"; return true;`);
  await until(`document.getElementById("video") && innerWidth > innerHeight`, 20000);
  await sleep(1000);
  // From 600 px wide the tabs are a navigation rail on the left (UX audit AUX-05).
  const land = await run(`const v = document.getElementById("video").getBoundingClientRect(), t = document.getElementById("tabs").getBoundingClientRect();
    return { left: v.left, bottom: v.bottom, tabs: [t.left, t.top, t.right], w: innerWidth, h: innerHeight,
      labels: [...document.querySelectorAll("#tabs a:not([hidden]) .tl")].filter((e) => e.getBoundingClientRect().width > 2).length };`);
  console.log("landscape player:", JSON.stringify(land));
  if (land.w >= 600) {
    if (land.tabs[0] !== 0 || land.tabs[1] !== 0 || land.left < land.tabs[2] - 1) fail("landscape: no navigation rail on the left, or the video is under it");
    if (land.bottom > land.h + 1) fail("landscape: the video reaches below the screen");
    if (land.labels < 3) fail("landscape: the rail hides its labels");
  } else if (land.bottom > land.tabs[1] + 1) fail("landscape: the video reaches under the tab bar");
  shot("8b-player-landscape");
  execSync("adb shell settings put system user_rotation 0");
  await sleep(3000);

  // A wide figure opens at full size when tapped (explorer of m05.L3: two plots side by side).
  await run(`location.hash = "#m05.L3"; return true;`);
  await until(`document.querySelector("figure.cell button")`);
  await run(`const b = document.querySelector("figure.cell button"); b.scrollIntoView(); b.click(); return true;`);
  await until(`document.querySelector("figure.cell .out img[src^='data:']") && document.querySelector("figure.cell .out img").complete`, 300000);
  await sleep(500);
  if (!(await run(`return getComputedStyle(document.querySelector("figure.cell .out"), "::after").content !== "none";`))) fail("a wide figure does not show that it opens larger");
  const zoomed = await run(`const i = document.querySelector("figure.cell .out img"); i.scrollIntoView(); i.click();
    await new Promise((ok) => setTimeout(ok, 300));
    const z = document.querySelector(".zoom img");
    const r = z ? z.getBoundingClientRect().width : 0;
    return { opened: !!z, width: r, screen: innerWidth };`);
  console.log("figure zoom:", JSON.stringify(zoomed));
  if (!zoomed.opened || !(zoomed.width > zoomed.screen)) fail("a wide figure does not open at full size");
  // The phone's Back closes the figure and stays on the lesson (predictive back, AUX-06:
  // the app's OnBackInvokedCallback on Android 13+, onBackPressed before).
  if (zoomed.opened) {
    execSync("adb shell input keyevent 4");
    await until(`!document.querySelector(".zoom") && location.hash === "#m05.L3"`, 10000);
    console.log("Back closes the figure: ok");
  }
  // A running exam (UX audit AUX-01): a tab, the phone's Back and the header back ask before
  // they end it (the safe choice has the focus; Back with the question open keeps the exam);
  // after a restart it resumes on the same question.
  const btn = (t, scope = "") => `[...document.querySelectorAll("${scope} button")].find((b) => b.textContent === ${JSON.stringify(t)})`;
  await run(`localStorage.removeItem("adcs-academy:exam-run"); location.hash = "#exam/m01"; return true;`);
  await until(btn("Start the exam"));
  // Leaving while the exam is prepared starts nothing (it ran on behind the other screen).
  await run(`${btn("Start the exam")}.click(); document.querySelector('#tabs a[data-tab="learn"]').click(); return true;`);
  await sleep(6000);
  if (await run(`return !!localStorage.getItem("adcs-academy:exam-run") || !!document.querySelector(".drill .prompt");`)) fail("an exam started after the learner had left");
  await run(`location.hash = "#exam/m01"; return true;`);
  await until(btn("Start the exam"));
  await run(`${btn("Start the exam")}.click(); return true;`);
  await until(`document.querySelector(".drill .prompt")`, 120000);
  await run(`${btn("I don't know", ".drill")}.click(); return true;`);
  await until(`/Question 2 of/.test(document.querySelector(".drill").innerText)`);
  const q2 = await run(`return document.querySelector(".drill .prompt").textContent;`);
  await run(`document.querySelector('#tabs a[data-tab="lectures"]').click(); return true;`);
  await until(`document.querySelector("dialog.confirm[open]")`);
  if (await run(`return document.activeElement.textContent;`) !== "Continue the exam") fail("exam guard: the safe choice does not have the focus");
  await run(`document.activeElement.click(); return true;`);
  await until(`!document.querySelector("dialog.confirm") && location.hash === "#exam/m01"`);
  execSync("adb shell input keyevent 4");
  await until(`document.querySelector("dialog.confirm[open]")`);
  shot("9a-exam-leave");
  execSync("adb shell input keyevent 4");
  await until(`!document.querySelector("dialog.confirm") && /Question 2 of/.test(document.querySelector(".drill").innerText)`);
  await run(`setTimeout(() => location.reload(), 100); return true;`);
  await sleep(1500);
  await until(btn("Resume the exam"), 60000);
  await run(`${btn("Resume the exam")}.click(); return true;`);
  await until(`document.querySelector(".drill .prompt")`, 120000);
  const resumed = await run(`return { same: document.querySelector(".drill .prompt").textContent === ${JSON.stringify(q2)},
    q2: /Question 2 of/.test(document.querySelector(".drill").innerText) };`);
  if (!resumed.same || !resumed.q2) fail(`exam resume: ${JSON.stringify(resumed)}`);
  await run(`document.getElementById("back").click(); return true;`);
  await until(`document.querySelector("dialog.confirm[open]")`);
  await run(`${btn("Stop the exam", "dialog.confirm")}.click(); return true;`);
  await until(`location.hash === "#exams" && !localStorage.getItem("adcs-academy:exam-run")`);
  console.log("exam guard and resume: ok");

  // Module exam (the course's adcs_academy.exam): mark the first statement set all true, then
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
  const ex = await run(`const s = JSON.parse(localStorage.getItem("adcs-academy:state"));
    return { rows: document.querySelectorAll("table.report tbody tr").length, head: document.querySelector("#view h2").textContent, exams: s.exams };`);
  console.log("exam m01:", JSON.stringify(ex), "statement set marked:", marked);
  const score = Number((/Score ([0-9.]+)/.exec(ex.head) || [])[1]);
  if (ex.rows !== 10 || !marked || !(score >= 0 && score <= 1) || !(ex.exams.length === 1 && ex.exams[0].kind === "exam" && ex.exams[0].format === 1))
    fail("module exam did not finish as expected");
  shot("10-exam-report");

  await run(`location.hash = "#practice"; return true;`);
  await until(`document.querySelector("#view .kicker")`);
  shot("11-practice");

  // Android stops the page's process when memory is short: the app starts the page again on the
  // same screen (before, the whole app closed).
  const pid = () => { try { return execSync("adb shell pidof academy.adcs.app").toString().trim(); } catch { return ""; } };
  const pid0 = pid();
  ws.send(JSON.stringify({ id: ++next, method: "Page.crash" }));
  await sleep(6000);
  ws.close();
  if (!pid0 || pid() !== pid0) fail(`the app did not survive a stopped page process (pid ${pid0} -> ${pid()})`);
  await attach();
  await until(`location.hash === "#practice" && document.querySelector("#view .kicker")`, 60000);
  console.log("page process stopped: the app starts the page again on the same screen");

  // Largest system text (UX audit AUX-02): at font scale 2.0 the tab labels that show fit,
  // the selected tab shows its label, the header title is not cut, nothing leaves the screen
  // to the right, and sticky parts start below the header. The change restarts the Activity.
  ws.close();
  execSync("adb shell settings put system font_scale 2.0");
  await sleep(5000);
  await attach();
  await until(`document.querySelector("#view .kicker")`, 60000);
  const BIG = `const tl = [...document.querySelectorAll("#tabs a:not([hidden]) .tl")].filter((t) => t.clientWidth > 2);
    const h1 = document.querySelector(".bar h1"), on = document.querySelector("#tabs a.on .tl");
    const out = tl.filter((t) => t.scrollWidth > t.clientWidth + 1).map((t) => "tab label cut: " + t.textContent);
    if (!on || on.clientWidth <= 2) out.push("selected tab has no label");
    if (h1.scrollHeight > h1.clientHeight + 2) out.push("header title cut: " + h1.textContent);
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push("page wider than the screen");
    const v = document.querySelector(".video-wrap"), bar = document.querySelector(".bar");
    if (v && Math.abs(parseFloat(getComputedStyle(v).top) - bar.getBoundingClientRect().height) > 2) out.push("video sticks under the header");
    return out;`;
  for (const h of ["", "m01.L1", `watch/${lec}`, "progress", "exams"]) {
    await run(`location.hash = "#${h}"; return true;`);
    await sleep(1500);
    const bad = await run(BIG);
    if (bad.length) fail(`font scale 2.0, #${h}: ${bad.join("; ")}`);
    if (h === "") shot("12-large-text");
  }
  execSync("adb shell settings put system font_scale 1.0");
  console.log("large text: checked 5 screens");
  ws.close();
  if (!process.exitCode) console.log("PASS");
})().catch((e) => { fail(e.stack || String(e)); process.exit(1); });
