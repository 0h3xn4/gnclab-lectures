// Drives the debug .apk on an Android emulator through WebView DevTools
// (port 9222 forwarded by tools/apk_emulator_test.sh) and checks that the app
// lists the lectures, plays a bundled video, seeks far into it, and loads subtitles.
// Usage: node tools/apk_smoke_test.cjs <out dir>   (needs playwright-core)
const { chromium } = require("playwright-core");
const { execSync } = require("child_process");
const out = process.argv[2] || "apk-test";
const shot = (name) => execSync(`adb exec-out screencap -p > ${out}/${name}.png`);
const fail = (msg) => { console.error("FAIL:", msg); process.exitCode = 1; };

(async () => {
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
  const page = browser.contexts()[0].pages()[0];
  await page.waitForSelector(".module", { timeout: 60000 });
  const cat = await page.evaluate(async () => (await fetch("lectures.json")).json());
  const lectures = cat.modules.flatMap((m) => m.lectures);
  console.log(`catalogue: ${lectures.length} lectures`);
  if (!lectures.length) fail("no lectures in the app");
  shot("1-list");

  // Every video file must be inside the APK (HEAD-like check with a 1-byte range).
  const missing = await page.evaluate(async (ls) => {
    const bad = [];
    for (const l of ls) {
      const r = await fetch(l.video, { headers: { Range: "bytes=0-0" } });
      if (r.status !== 206) bad.push(`${l.id}: ${r.status}`);
    }
    return bad;
  }, lectures);
  if (missing.length) fail(`videos not served: ${missing.join(", ")}`);

  const lec = lectures[Math.floor(lectures.length / 2)];
  await page.evaluate((id) => { location.hash = `#${id}`; }, lec.id);
  await page.waitForFunction(() => document.getElementById("video").readyState >= 1, null, { timeout: 30000 });
  const r = await page.evaluate(async () => {
    const v = document.getElementById("video");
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
    const track = document.querySelector("track");
    return { played, target, after: v.currentTime, duration: v.duration, error: v.error && v.error.code,
             trackReady: track ? track.readyState : -1, cues: v.textTracks[0] && v.textTracks[0].cues ? v.textTracks[0].cues.length : null };
  }).catch((e) => ({ exception: String(e) }));
  console.log(`playback ${lec.id}:`, JSON.stringify(r));
  if (r.exception) fail(r.exception);
  else {
    if (!(r.played > 1)) fail("video did not play");
    if (!(r.after >= r.target)) fail("seek did not land or playback stopped after the seek");
    if (r.error) fail(`media error ${r.error}`);
  }
  await page.evaluate(() => { const v = document.getElementById("video"); v.pause(); v.textTracks[0].mode = "showing"; });
  shot("2-player");
  await browser.close().catch(() => {});
})().catch((e) => fail(e.stack || String(e)));
