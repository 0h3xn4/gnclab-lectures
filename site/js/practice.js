// Practice: drills with answer checking, the daily review queue, derivation checks and live
// explorers. All checks run the course's own Python code (engine.js). Results are recorded in
// the course progress (store.js) with the same rules as `adcs-academy drill` and `adcs-academy derive`.
import { ctx, go, screen } from "./app.js";
import { el, keepInView, modNo, today } from "./util.js";
import { TIMING } from "./theme.js";
import * as store from "./store.js";
import * as engine from "./engine.js";
import { hooks, stepKinds, pageFixups } from "./learn.js";
import { sections as progressSections } from "./progress.js";
import * as code from "./code.js";
import * as exam from "./exam.js";
import { busyLine } from "./busy.js";
import { playerExtras } from "./lectures.js";
import { errorBox } from "./errors.js";
import * as prefs from "./prefs.js";

// ---------- helpers ----------
export function conceptInfo(cid) {
  for (const mod of ctx.course.modules) {
    if (mod.concepts[cid]) {
      const lesson = mod.lessons.find((l) => l.concepts.includes(cid));
      return { id: cid, title: mod.concepts[cid].title, section: mod.concepts[cid].section || "", module: mod, lesson };
    }
  }
  return null;
}

// Mixed review order (DID-11), the same rule as adcs_academy.drills.interleave: the next problem
// comes from another lesson where possible; a lesson with more than half of the rest goes first.
export function interleave(ids) {
  const lessonOf = (c) => conceptInfo(c)?.lesson?.id ?? null;
  const left = ids.slice(), out = [];
  while (left.length) {
    const prev = out.length ? lessonOf(out[out.length - 1]) : undefined;
    const count = new Map();
    for (const c of left) count.set(lessonOf(c), (count.get(lessonOf(c)) || 0) + 1);
    let big;
    for (const [l, n] of count) if (l !== prev && 2 * n > left.length) { big = l; break; }
    let k = left.findIndex((c) => lessonOf(c) !== prev && (big === undefined || lessonOf(c) === big));
    if (k < 0) k = 0;
    out.push(left.splice(k, 1)[0]);
  }
  return out;
}

// The next step after one drill answer (DID-13, DID-15): about the task only.
const daysText = (due) => {
  const n = Math.round((new Date(due) - new Date(today())) / 86400000);
  return n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
};
export function rereadText(cid) {
  const c = conceptInfo(cid);
  if (!c || !c.lesson) return "";
  return `M${modNo(c.module.id)} · L${c.lesson.n} ${c.lesson.title}${c.section ? `, “${c.section}”` : ""}`;
}
export function nextStepText(cid, ok, entry, dueBefore) {
  if (ok === null) { const r = rereadText(cid); return r ? `Next: re-read ${r}, then try again.` : ""; }
  if (!ok) {
    const r = rereadText(cid);
    return `Wrong answers are part of practice. Next: ${r ? `re-read ${r}; ` : ""}this concept comes back ${daysText(entry.due)}.`;
  }
  if (dueBefore === entry.due) return `Next: its review date stays ${entry.due} (${daysText(entry.due)}). A correct answer moves it up only on that day.`;
  return `Next: this concept comes back on ${entry.due} (${daysText(entry.due)}).`;
}

// The engine's busy line for this screen (busy.js), removed with the screen.
export function statusLine() {
  const { node, off } = busyLine();
  const prev = ctx.cleanup;
  ctx.cleanup = () => { off(); prev?.(); };
  return node;
}

// Leitner box as the learner reads it: "level 3 of 6" (box 0 = not right yet).
export const level = (e) => `level ${e.box} of ${store.INTERVALS.length - 1}`;

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ---------- one drill session ----------
// Asks one problem per concept id, in order. options.record: write the Leitner result.
// options.feedback false (exams): no result between questions; onDone gets every answer.
export function drillSession(box, conceptIds, { record = true, feedback = true, title = "", onDone = null, source = "drill" } = {}) {
  let i = 0, right = 0, scored = 0;
  const results = [];
  const status = statusLine();
  const card = el("div", { class: "drill" });
  box.replaceChildren(card, status);

  // note: a line above the problem, e.g. why it is a new one
  async function ask(note = "") {
    if (i >= conceptIds.length) return finish();
    const cid = conceptIds[i];
    card.replaceChildren(el("p", { class: "muted small" }, `${title ? title + " · " : ""}Question ${i + 1} of ${conceptIds.length}`),
      el("p", { class: "muted" }, "Making a problem…"));
    let p;
    try { p = await engine.problem(cid); }
    catch (e) { card.replaceChildren(errorBox({ what: "The problem could not be made.", error: e, retry: () => ask(note) })); return; }
    // Python was started again meanwhile (a stopped check, little memory): it no longer knows the problem
    const lost = () => ask("Python was started again, so this is a new problem. Nothing was scored.");
    const input = el("input", { type: "text", class: "answer", autocomplete: "off", autocapitalize: "off", spellcheck: "false",
      enterkeyhint: "go", "aria-label": "Your answer", placeholder: p.size > 1 ? `${p.size} numbers, e.g. 0.1, 0.2, 0.3` : "e.g. 0.25 or sqrt(2)/2" });
    const msg = el("p", { class: "small", role: "status" });
    const result = el("div", { class: "result" });
    const checkBtn = el("button", { class: "btn primary" }, "Check");
    const skipBtn = el("button", { class: "btn" }, "Skip");
    const nextBtn = el("button", { class: "btn primary", hidden: true }, i + 1 < conceptIds.length ? "Next ›" : "Finish");
    const done = (ok, r) => {
      input.disabled = true; checkBtn.hidden = true; skipBtn.hidden = true; nextBtn.hidden = false;
      results.push({ concept: cid, ok, given: input.value });
      let next = "";
      if (ok !== null && record) {
        const before = store.load().concepts[cid]?.due;
        const detail = { source, kind: p.kind, given: input.value.trim().slice(0, 200), seconds: Math.round((performance.now() - shown) / 100) / 10 };
        next = nextStepText(cid, ok, store.recordConcept(cid, ok, undefined, detail), before);
      } else if (ok === null && record) next = nextStepText(cid, null);
      if (ok !== null) { scored++; right += ok; }
      if (feedback) {
        result.replaceChildren(
          ok === true ? el("p", { class: "ok" }, "✓ Correct") : ok === false ? el("p", { class: "bad" }, `✗ Expected ${r.expected}`)
            : el("p", { class: "muted" }, `Skipped, not scored. The answer was ${r.expected}`),
          el("p", { class: "small muted why" }, `Why: ${r.why}`),
          next ? el("p", { class: "small next-step" }, next) : "");
      } else {
        nextBtn.click();
        return;
      }
      nextBtn.focus({ preventScroll: true });
      // the result shows above the buttons, so the hand does not cover it, and both are kept
      // in view (between the top bar and the tab bar), also after the keyboard closes; the
      // buttons move down, so a quick second tap on Check does not land on Next
      keepInView(result, nextBtn.parentElement, TIMING.keepInView);
    };
    checkBtn.onclick = async () => {
      if (!input.value.trim()) { msg.textContent = "Type an answer, or skip."; return; }
      checkBtn.disabled = skipBtn.disabled = true;
      try {
        const r = await engine.answer(p.token, input.value);
        if (r.expired) return lost();
        if (r.error) { msg.textContent = r.error; msg.className = "small bad"; checkBtn.disabled = skipBtn.disabled = false; return; }
        msg.textContent = "";
        done(r.ok, r);
      } catch (e) { msg.replaceChildren(errorBox({ what: "Your answer was not checked.", error: e, next: "Tap Check to try again." })); checkBtn.disabled = skipBtn.disabled = false; }
    };
    skipBtn.onclick = async () => {
      checkBtn.disabled = skipBtn.disabled = true;
      try {
        const r = await engine.skip(p.token);
        if (r.expired) return lost();
        done(null, r);
      } catch (e) { msg.replaceChildren(errorBox({ what: "The answer could not be shown.", error: e, next: "Tap Skip to try again." })); checkBtn.disabled = skipBtn.disabled = false; }
    };
    nextBtn.onclick = () => { i++; ask(); };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") checkBtn.click(); });
    const shown = performance.now();
    card.replaceChildren(
      el("p", { class: "muted small" }, `${title ? title + " · " : ""}Question ${i + 1} of ${conceptIds.length} · ${p.title}`),
      note ? el("p", { class: "small", role: "status" }, note) : "",
      el("p", { class: "prompt" }, p.prompt),
      el("p", { class: "small muted" }, `Accepted: ${p.accepted}.`),
      input, msg, result, el("div", { class: "row buttons" }, checkBtn, skipBtn, nextBtn));
    input.focus({ preventScroll: true });
  }

  function finish() {
    if (onDone) { onDone(results); return; }
    const skipped = results.filter((r) => r.ok === null).length;
    card.replaceChildren(el("p", { class: "t" }, `Score: ${right}/${scored}`),
      skipped ? el("p", { class: "small muted" }, `${skipped} skipped, not scored.`) : "",
      el("p", { class: "small muted" }, "Missed concepts come back tomorrow in the review queue."),
      el("div", { class: "row buttons" },
        el("button", { class: "btn", onclick: () => drillSession(box, conceptIds, { record, feedback, title, onDone, source }) }, "Drill again"),
        el("button", { class: "btn", onclick: () => go("practice") }, "Review queue")));
  }
  ask();
}

// ---------- lesson hooks ----------
function drillHook(node, l) {
  const box = el("div");
  const concepts = l.concepts.map(conceptInfo).filter(Boolean);
  node.append(el("div", { class: "callout" },
    el("p", {}, "New numbers every time. Paper and a calculator are fine; your workspace code is not."),
    el("ul", { class: "small" }, concepts.map((c) => {
      const e = store.load().concepts[c.id];
      return el("li", {}, c.title, e ? el("span", { class: "muted" }, ` · ${level(e)}, ${e.right} right, ${e.wrong} wrong`) : null);
    })),
    box,
    el("button", { class: "btn tonal", onclick: (ev) => { ev.target.remove(); drillSession(box, l.concepts, { title: "Drill" }); } },
      `Start the drill (${concepts.length} problems)`)));
  engine.warmUp();
}

// Quick check after a Read subsection (DID-04): one problem per concept, the answer and the
// reason after each one. Answers count as drill answers (review queue).
function tryHook(node) {
  const ids = (node.dataset.concepts || "").split(",").filter((c) => conceptInfo(c));
  if (!ids.length) return;
  const box = el("div");
  const n = ids.length;
  node.append(el("div", { class: "callout quick-check" },
    el("p", {}, el("strong", {}, "Quick check. "), `${n} problem${n > 1 ? "s" : ""} on the part you just read. The answer and the reason come after each one.`),
    box,
    el("button", { class: "btn tonal", onclick: (ev) => { ev.target.remove(); drillSession(box, ids, { title: "Quick check", source: "quick", onDone: (r) => quickDone(box, r) }); } },
      "Try it")));
}

// Recall first (DID-03): one problem per concept from earlier lessons that this lesson uses,
// before the Read part. Answers count as drill answers (review queue).
function recallHook(node) {
  const ids = (node.dataset.concepts || "").split(",").filter((c) => conceptInfo(c));
  if (!ids.length) return;
  const box = el("div");
  const n = ids.length;
  node.append(el("div", { class: "callout quick-check recall" },
    el("p", {}, el("strong", {}, "Recall first. "), `${n} problem${n > 1 ? "s" : ""} from earlier lessons that this lesson builds on. Answer from memory.`),
    el("p", { class: "small muted" }, ids.map((c) => conceptInfo(c).title).join(" · ")),
    box,
    el("button", { class: "btn tonal", onclick: (ev) => { ev.target.remove(); drillSession(box, ids, { title: "Recall first", source: "recall", onDone: (r) => recallDone(box, r) }); } },
      "Start")));
}

// Entry test (DID-07): one problem per concept of the lesson, before the Read part. A full pass
// does the drill step and marks the lesson as read; the code exercise stays.
function entryTest(body, l) {
  if (!l.concepts.length) return;
  const state = store.load();
  if (l.concepts.every((c) => (state.concepts[c]?.right || 0) > 0)) return;   // drill step done
  const read = body.querySelector(".sec-read");
  if (!read) return;
  const box = el("div");
  const n = l.concepts.length;
  const card = el("div", { class: "callout entry-test" },
    el("p", {}, el("strong", {}, "Know this lesson already? "), `Entry test: ${n} problem${n > 1 ? "s" : ""}, one per concept, about 5 minutes. A full pass does the drill step and marks the lesson as read.`),
    box,
    el("div", { class: "row buttons" },
      el("button", { class: "btn", onclick: (ev) => { ev.target.parentNode.remove(); drillSession(box, l.concepts, { title: "Entry test", source: "entry", onDone: (r) => entryDone(box, l, r) }); } },
        "Take the entry test"),
      // try before you read (DID-12): one problem, not scored, the answer at once
      el("button", { class: "btn text", onclick: (ev) => { ev.target.parentNode.remove(); drillSession(box, [l.concepts[0]], { title: "Try before you read", record: false, onDone: () => box.append(el("p", { class: "small" }, "Not scored. Now read the lesson: it answers this problem.")) }); } },
        "Try one problem first")));
  read.querySelector("h2")?.after(card);
}

function entryDone(box, l, results) {
  const right = results.filter((r) => r.ok).length;
  if (right === l.concepts.length) {
    store.setRead(l.id, true);
    box.replaceChildren(el("p", { class: "small ok" }, "Entry test passed. The drill step is done and the lesson is marked as read: read only the parts that you need.",
      l.derivations.length || l.code_in_app || l.has_grader ? " The other steps of this lesson stay." : ""));
  } else {
    box.replaceChildren(el("p", { class: "small" }, `${right} of ${l.concepts.length} right. Read the lesson: wrong answers are part of practice, and these concepts come back in your review.`));
  }
}

// Check yourself with typed answers (DID-08, DID-09): type, then compare with the key points
// (from the interview bank) or with the lesson, and mark the points you had. Practice only:
// the marks go to the event log, never into progress.
function selfCheck(body, l) {
  const list = body.querySelector(".sec-check ol");
  if (!list || !l.selfcheck?.length) return;
  [...list.children].forEach((li, i) => {
    const sc = l.selfcheck[i];
    if (!sc) return;
    const area = el("textarea", { class: "answer selfcheck-input", rows: 3, "aria-label": `Your answer to question ${i + 1}` , placeholder: "Your answer, from memory" });
    const out = el("div", { class: "selfcheck-out" });
    const btn = el("button", { class: "btn tonal" }, "Compare");
    btn.onclick = () => {
      if (!area.value.trim()) { out.replaceChildren(el("p", { class: "small" }, "Type an answer first: the comparison helps only after you recalled it.")); return; }
      area.readOnly = true; btn.remove();
      if (!sc.points.length) {
        out.replaceChildren(el("p", { class: "small muted" }, `No key points for this question. Compare your answer with the Read part of this lesson.`));
        store.logEvent("selfcheck", { question: `${l.id}#${i + 1}`, chars: area.value.length, had: [], of: 0 });
        return;
      }
      const boxes = sc.points.map((p) => el("input", { type: "checkbox" }));
      const done = el("button", { class: "btn" }, "Done");
      out.replaceChildren(el("p", { class: "small" }, "Key points. Tick the ones you had:"),
        el("ul", { class: "small keypoints" }, sc.points.map((p, k) => el("li", {}, el("label", {}, boxes[k], " ", p)))), done);
      done.onclick = () => {
        const had = boxes.map((b, k) => (b.checked ? k + 1 : 0)).filter(Boolean);
        store.logEvent("selfcheck", { question: `${l.id}#${i + 1}`, chars: area.value.length, had, of: sc.points.length });
        boxes.forEach((b) => (b.disabled = true)); done.remove();
        const missed = sc.points.length - had.length;
        out.append(el("p", { class: "small" }, missed ? `Re-read the lesson for the ${missed} point${missed > 1 ? "s" : ""} you missed. This is practice: it does not change your progress.` : "All points. This is practice: it does not change your progress."));
      };
    };
    li.append(area, el("div", { class: "row" }, btn), out);
  });
}

// One optional reflection question after a lesson (DID-21): saved on the phone (state field
// reflections, as on a computer), never graded, shown again when a review asks this lesson.
export const REFLECT_Q = "What was hardest in this lesson, and what will you do about it?";
function reflection(body, l) {
  const sec = body.querySelector(".sec-check");
  if (!sec) return;
  const old = store.load().reflections?.[l.id];
  const area = el("textarea", { class: "answer selfcheck-input", rows: 3, "aria-label": REFLECT_Q, placeholder: "Optional, only on this phone, never graded" });
  area.value = old?.text || "";
  const msg = el("p", { class: "small muted", role: "status" }, old ? `Saved on ${old.date}.` : "");
  const save = el("button", { class: "btn" }, "Save note");
  save.onclick = () => {
    store.saveReflection(l.id, area.value);
    msg.textContent = area.value.trim() ? "Saved. It comes back at your next review of this lesson." : "Note removed.";
  };
  sec.append(el("div", { class: "callout reflect" }, el("p", {}, el("strong", {}, "After the lesson (optional). "), REFLECT_Q), area, el("div", { class: "row" }, save), msg));
}

function recallDone(box, results) {
  const scored = results.filter((r) => r.ok !== null);
  const right = scored.filter((r) => r.ok).length;
  box.replaceChildren(el("p", { class: "small" }, scored.length ? `${right} of ${scored.length} right. ` : "",
    "A wrong answer here is a sign to look back at that lesson part first."));
}

// The end of a quick check: no score screen with a "Review queue" button, the reading goes on.
function quickDone(box, results) {
  const scored = results.filter((r) => r.ok !== null);
  const right = scored.filter((r) => r.ok).length;
  box.replaceChildren(el("p", { class: "small" }, scored.length ? `${right} of ${scored.length} right. ` : "",
    "Wrong answers are part of learning: these concepts come back in your review."));
}

// Worked example with fading (DID-06). The page shows the full example (static text). Then
// two rounds with new numbers: round 1 leaves the last step to the learner, round 2 the last
// two. Rounds are practice only: nothing goes into the review queue.
export const WORKED_ROUNDS = 2;

export const STRONG_BOX = 3;   // every concept of the lesson at this level: examples hidden (DID-07)
export const isStrong = (l, state = store.load()) => l.concepts.length > 0 && l.concepts.every((c) => (state.concepts[c]?.box || 0) >= STRONG_BOX);

function workedHook(node, l) {
  const lessonId = node.dataset.lesson;
  if (l && isStrong(l)) {
    // less guidance when results are good: the example stays one tap away
    const pre = node.querySelector(".worked-full");
    const det = el("details", { class: "worked-hidden" },
      el("summary", {}, "Worked example (hidden: every concept of this lesson is at level 3 or higher)"));
    if (pre) det.append(pre);
    node.replaceChildren(det);
    return;
  }
  const box = el("div", { class: "worked-rounds" });
  const start = el("button", { class: "btn tonal" }, "Your turn: new numbers");
  node.prepend(el("p", { class: "small muted" }, el("strong", {}, "Worked example. "),
    "Read it from top to bottom: what is given, what to find, then each step. Then you get new numbers and do the last steps."));
  node.append(box, start);
  start.onclick = () => { start.remove(); workedRound(box, lessonId, 1); };
  engine.warmUp();
}

async function workedRound(box, lessonId, round) {
  const card = el("div", { class: "drill" }, el("p", { class: "muted" }, "Making new numbers…"));
  box.append(card);
  let r;
  try { r = await engine.workedRound(lessonId, round); }
  catch (e) { card.replaceChildren(errorBox({ what: "The example could not be made.", error: e, retry: () => { card.remove(); workedRound(box, lessonId, round); } })); return; }
  const asked = r.steps.filter((st) => st.ask);
  // The round has the layout of the full example (Given, Find, numbered steps); each asked
  // step is an empty slot (li.wx-ask) that gets the answer field, one step after the other.
  const view = el("div", { class: "worked-round", html: r.html });
  card.replaceChildren(
    el("p", { class: "muted small" }, `Your turn ${round} of ${WORKED_ROUNDS} · the last ${asked.length > 1 ? `${asked.length} steps` : "step"} ${asked.length > 1 ? "are" : "is"} yours`),
    view);
  const slots = [...view.querySelectorAll("li.wx-ask")];
  const nextStep = () => {
    const li = slots.shift();
    if (!li) return roundDone();
    const st = asked.find((a) => a.n === Number(li.dataset.n));
    const body = li.querySelector(".wx-body");
    li.classList.add("wx-now");
    const input = el("input", { type: "text", class: "answer", autocomplete: "off", autocapitalize: "off", spellcheck: "false",
      enterkeyhint: "go", "aria-label": `Step ${st.n}: ${st.ask}`, placeholder: st.size > 1 ? `${st.size} numbers` : "a number" });
    const msg = el("p", { class: "small", role: "status" });
    const checkBtn = el("button", { class: "btn primary" }, "Check");
    const skipBtn = el("button", { class: "btn" }, "Show the step");
    const row = el("div", { class: "row buttons" }, checkBtn, skipBtn);
    body.append(el("p", { class: "small muted" }, `Accepted: ${st.accepted}.`), input, msg, row);
    const finishStep = (res) => {
      li.classList.remove("wx-now");
      const mark = res.ok === true ? el("p", { class: "wx-mark ok" }, "✓ Correct.")
        : res.ok === false ? el("p", { class: "wx-mark bad" }, "✗ Not this value. The step:")
        : el("p", { class: "wx-mark muted" }, "The step:");
      body.replaceChildren(mark, el("div", { html: res.html }));
      nextStep();
    };
    const send = async (text) => {
      checkBtn.disabled = skipBtn.disabled = true;
      try {
        const res = await engine.workedCheck(r.token, st.n, text);
        if (res.expired) { card.remove(); workedRound(box, lessonId, round); return; }   // Python was started again
        if (res.error) { msg.textContent = res.error; msg.className = "small bad"; checkBtn.disabled = skipBtn.disabled = false; return; }
        finishStep(res);
      } catch (e) { msg.replaceChildren(errorBox({ what: "Your answer was not checked.", error: e, next: "Tap Check to try again." })); checkBtn.disabled = skipBtn.disabled = false; }
    };
    checkBtn.onclick = () => { if (!input.value.trim()) { msg.textContent = "Type an answer, or show the step."; return; } send(input.value); };
    skipBtn.onclick = () => send(null);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") checkBtn.click(); });
    input.focus({ preventScroll: true });
    li.scrollIntoView({ block: "nearest" });
  };
  const roundDone = () => {
    if (round < WORKED_ROUNDS) {
      const more = el("button", { class: "btn tonal" }, `Your turn ${round + 1}: more steps`);
      more.onclick = () => { more.remove(); workedRound(box, lessonId, round + 1); };
      card.append(more);
      more.focus({ preventScroll: true });
    } else {
      card.append(el("p", { class: "small" }, "Now the full task without steps: the quick check below, then the lesson drill. A wrong step is part of learning: tap below for new numbers."),
        el("button", { class: "btn", onclick: () => { box.replaceChildren(); workedRound(box, lessonId, 1); } }, "New numbers"));
    }
  };
  nextStep();
}

function deriveHook(node, l, mod) {
  const items = l.derivations.map((id) => ({ id, ...mod.derivations[id] }));
  if (!items.length) return;
  const wrap = el("div", { class: "derive" });
  for (const d of items) {
    const st = () => store.load().derivations[d.id] || {};
    const input = el("input", { type: "text", class: "answer", autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "go",
      "aria-label": `Your result for ${d.id}`, placeholder: "your result" });
    const msg = el("p", { class: "small feedback", role: "status" });   // above the input: the hand is below
    const head = el("p", {}, el("strong", {}, `${d.id.split(".")[1]} `), d.prompt);
    const badge = el("span", { class: "small" });
    const paint = () => { const s = st(); badge.textContent = s.done ? " ✓ done" : ""; /* no try count (DID-15) */ badge.className = s.done ? "small ok" : "small muted"; };
    paint();
    const btn = el("button", { class: "btn tonal" }, "Check");
    btn.onclick = async () => {
      btn.disabled = true; msg.textContent = "Checking…"; msg.className = "small feedback muted";
      try {
        const r = await engine.derive(d.id, input.value);
        if (r.recorded) store.recordDerivation(d.id, r.ok);
        msg.textContent = (r.ok ? "✓ " : "✗ ") + r.message;
        msg.className = `small feedback ${r.ok ? "ok" : "bad"}`;
        paint();
      } catch (e) { msg.replaceChildren(errorBox({ what: "Your result was not checked.", error: e, next: "Tap Check to try again." })); msg.className = "small feedback"; }
      btn.disabled = false;
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") btn.click(); });
    wrap.append(el("div", { class: "derive-item" }, head, badge,
      el("p", { class: "small muted" }, `Symbols: ${d.symbols.join(", ")}. Python syntax: 2*sin(phi)**2, sqrt(x), pi.${d.mode === "exact" ? " Checked exactly: use fractions, not decimals." : ""}`),
      msg, el("div", { class: "row" }, input, btn)));
  }
  node.append(el("div", { class: "callout" }, el("p", { class: "small" }, "Derive on paper. Type only your final result. The check says right or wrong; it never shows the result."), wrap));
  engine.warmUp();
}

// "See it" cells: run the explorer live, with sliders, in Python.
// The code of the cells above one (as in a notebook, a cell may use names that they import).
export const cellsBefore = (body, fig) => {
  const all = [...body.querySelectorAll("figure.cell")];
  return all.slice(0, all.indexOf(fig)).map((f) => f.querySelector("pre code")?.textContent || "");
};

function liveCells(body) {
  for (const fig of body.querySelectorAll("figure.cell:not(.own)")) {
    const code = fig.querySelector("pre code")?.textContent;
    if (!code) continue;
    const run = () => engine.runCell(code, cellsBefore(body, fig));
    const btn = el("button", { class: "btn small-btn" }, "Run it live");
    fig.append(btn);
    btn.onclick = async () => {
      btn.disabled = true;
      const out = fig.querySelector(".out");
      const controls = el("div", { class: "controls" });
      const status = el("p", { class: "small muted", role: "status" }, "Running…");
      const busy = busyLine({ replaces: status });
      out.after(busy.node, status, controls);   // sliders below the figure: the finger does not cover it
      const off = busy.off;
      try {
        const r = await run();
        showOutputs(out, r.outputs);
        status.textContent = "";
        busy.node.remove();
        btn.remove();
        if (r.token) buildControls(controls, r, out, status, run);
      } catch (e) { status.replaceChildren(errorBox({ what: "The figure could not be made.", error: e, next: "Tap Run it live to try again." })); btn.disabled = false; }
      off();
    };
  }
}

// Swap in the new outputs only once their pictures are decoded: an <img> that is not
// decoded yet has no height, and the page would jump while a slider moves.
export async function showOutputs(out, outputs) {
  const nodes = outputs.map((o) => o.type === "image" ? el("img", { src: `data:image/png;base64,${o.png}`, alt: "Figure" })
    : el("pre", { class: `out-text ${o.type === "error" ? "bad" : ""}` }, o.text));
  await Promise.all(nodes.filter((n) => n.tagName === "IMG").map((img) => img.decode().catch(() => {})));
  out.replaceChildren(...nodes);
}

// Live controls: the picture follows a slider while it moves, not only when the finger
// lifts. One redraw runs at a time; moves made meanwhile are merged, and the newest values
// are drawn next. So a slow redraw never builds a queue, and the last picture always shows
// where the slider stopped.
// The pictures of one explorer keep one size and its text keeps its number of lines
// (academy_app._capture), so the sliders below do not move under the finger.
// rerun: runs the cell again, for a new token after Python was started again.
export function buildControls(box, r, out, status, rerun = null) {
  const values = {};
  let token = r.token;
  const redraw = async () => {
    let res = await engine.updateExplorer(token, { ...values });
    if (res.expired && rerun) {
      token = (await rerun()).token;
      res = await engine.updateExplorer(token, { ...values });
    }
    if (res.expired) throw new Error("This figure has expired.");
    return res.outputs;
  };
  let busy = false, again = false;
  status.classList.add("live-status");       // keeps its height: the figure does not jump
  const update = async () => {
    if (busy) { again = true; return; }
    busy = true;
    // say "Updating" only when a redraw is slow; a fast one would only make it flicker
    const slow = setTimeout(() => { status.textContent = "Updating…"; }, TIMING.slowRedraw);
    // keep "Updating…" while more moves wait, so that it does not blink during a drag
    try { await showOutputs(out, await redraw()); if (!again) status.textContent = ""; }
    catch (e) { status.replaceChildren(errorBox({ what: "The figure was not updated.", error: e, next: "Move a slider to try again. If it happens again, open the page again." })); }
    clearTimeout(slow);
    busy = false;
    if (again) { again = false; update(); }
  };
  for (const c of r.controls) {
    values[c.name] = c.value;
    if (c.kind === "bool") {
      const cb = el("input", { type: "checkbox", checked: !!c.value, onchange: () => { values[c.name] = cb.checked; update(); } });
      box.append(el("label", { class: "ctl row" }, cb, el("span", { class: "small" }, c.label)));
      continue;
    }
    const log = c.kind === "log";
    const toSlider = (v) => (log ? Math.log(v) / Math.log(c.base || 10) : v);
    const fromSlider = (x) => (log ? (c.base || 10) ** x : x);
    const show = el("span", { class: "small val" });
    const fmtV = (v) => (Math.abs(v) >= 1000 || (Math.abs(v) < 0.01 && v !== 0) ? (+v).toExponential(2) : String(+(+v).toFixed(4)));
    show.textContent = fmtV(c.value);
    const range = el("input", { type: "range", min: c.min, max: c.max, step: c.step, value: toSlider(c.value), "aria-label": c.label });
    const moved = () => {
      const v = fromSlider(+range.value);
      show.textContent = fmtV(v);
      if (v === values[c.name]) return;
      values[c.name] = v;
      update();
    };
    range.oninput = moved;      // while it moves
    range.onchange = moved;     // keyboard and screen readers may send only this
    box.append(el("label", { class: "ctl" }, el("span", { class: "small" }, c.label, " = ", show), range));
  }
}

// Quick check under a lecture (DID-04): one problem per concept of its lesson. When the video
// ends, the check becomes the next step.
function lectureCheck(lec, video) {
  const found = ctx.lessonById.get(lec.id);
  const ids = found ? found.lesson.concepts : [];
  if (!ids.length) return null;
  const box = el("div");
  const start = el("button", { class: "btn tonal", onclick: () => { start.remove(); drillSession(box, ids, { title: "Quick check", source: "quick", onDone: (r) => quickDone(box, r) }); } },
    "Start the quick check");
  const node = el("section", { class: "callout quick-check" },
    el("p", {}, el("strong", {}, "After the lecture: "), `${ids.length} problems, one for each concept of this lesson. The answer and the reason come after each one.`),
    box, start);
  video.addEventListener("ended", () => {
    if (!start.isConnected) return;
    start.classList.replace("tonal", "primary");
    document.getElementById("p-next")?.classList.remove("primary");   // one main action at a time
    start.focus({ preventScroll: true });
    node.scrollIntoView({ block: "nearest" });
  });
  engine.warmUp();
  return node;
}

// Why spaced, mixed and difficult practice helps (DID-18). REVIEW: the same text as adcs_academy/why.py
// (draft of 2026-12-18); check it against the cited papers.
export const WHY = {
  "title": "Why reviews come back later, and why they feel hard",
  "points": [
    "Spaced practice: you remember longer when you practise a topic again after a gap than when you practise it the same amount in one sitting (Cepeda et al., 2006).",
    "Testing: to recall an answer yourself and then check it helps memory more than to read the text again (Roediger and Karpicke, 2006; Dunlosky et al., 2013).",
    "Mixed review: problems from different lessons in one session make you choose the method yourself, as in an exam (Rohrer and Taylor, 2007).",
    "Hard is useful: gaps, recall and mixing feel slower, but they often give better results later. Bjork (1994) calls them desirable difficulties."
  ],
  "refs": [
    "N. J. Cepeda, H. Pashler, E. Vul, J. T. Wixted, D. Rohrer: Distributed practice in verbal recall tasks. Psychological Bulletin 132(3), 2006, 354-380.",
    "H. L. Roediger, J. D. Karpicke: Test-enhanced learning. Psychological Science 17(3), 2006, 249-255.",
    "J. Dunlosky, K. A. Rawson, E. J. Marsh, M. J. Nathan, D. T. Willingham: Improving students' learning with effective learning techniques. Psychological Science in the Public Interest 14(1), 2013, 4-58.",
    "D. Rohrer, K. Taylor: The shuffling of mathematics problems improves learning. Instructional Science 35, 2007, 481-498.",
    "R. A. Bjork: Memory and metamemory considerations in the training of human beings. In J. Metcalfe, A. Shimamura (eds.): Metacognition, MIT Press, 1994, 185-205."
  ]
};

function whyBox() {
  return el("details", { class: "why small" }, el("summary", {}, WHY.title),
    el("ul", {}, WHY.points.map((p) => el("li", {}, p))),
    el("p", { class: "muted" }, "References: ", WHY.refs.join(" ")));
}

// ---------- the Practice tab ----------
export function show() {
  const v = screen({ title: "Practice" });
  const state = store.load();
  const due = interleave(store.dueConcepts().filter((c) => conceptInfo(c)));
  const box = el("div");
  const review = el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Review queue"));
  if (due.length) {
    const most = prefs.get().review;              // 0 = all
    const now = most ? due.slice(0, most) : due;
    const notes = store.load().reflections || {};
    const noted = [...new Set(now.map((c) => conceptInfo(c)?.lesson).filter((l) => l && notes[l.id]))];
    review.append(el("p", {}, `${due.length} concept${due.length > 1 ? "s" : ""} due today${due.length > now.length ? ` (${now.length} now)` : ""}.`),
      noted.length ? el("ul", { class: "small reflect-notes" }, noted.map((l) => el("li", {}, `Your note on ${l.id} (${notes[l.id].date}): ${notes[l.id].text}`))) : "",
      box, el("button", { class: "btn primary", onclick: (e) => { e.target.remove(); drillSession(box, now, { title: "Review", source: "review" }); } }, "Start the review"));
  } else {
    const any = Object.keys(state.concepts).length;
    review.append(el("p", { class: "muted" }, any ? "Nothing is due today. Good." : "Drill a lesson first: open a lesson and tap \"Start the drill\". Concepts you drill come back here on review days."));
  }
  review.append(whyBox());
  v.append(review);

  // Derivations due again (DID-10): derive on paper, check the result on the lesson page.
  const derivs = store.dueDerivations().map((id) => {
    const mod = ctx.course.modules.find((m) => m.derivations?.[id]);
    return mod && { id, mod, d: mod.derivations[id], l: mod.lessons.find((x) => x.id === mod.derivations[id].lesson) };
  }).filter((x) => x && x.l);
  if (derivs.length) {
    v.append(el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Derive again"),
      el("p", { class: "small muted" }, "Derive on paper again, then check your result on the lesson page."),
      derivs.map(({ id, mod, d, l }) => el("button", { class: "card", onclick: () => go(l.id) },
        el("div", { class: "muted small" }, `Module ${modNo(mod.id)} · Lesson ${l.n} · ${id.split(".")[1]}`),
        el("div", { class: "t" }, d.prompt)))));
  }

  // Lessons read but not drilled yet.
  const todo = [];
  for (const mod of ctx.course.modules) for (const l of mod.lessons) {
    if (store.lesson(l.id).read && l.concepts.some((c) => !state.concepts[c])) todo.push({ l, mod });
  }
  if (todo.length) {
    v.append(el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Read, not drilled yet"),
      todo.slice(0, 8).map(({ l, mod }) => el("button", { class: "card", onclick: () => go(l.id) },
        el("div", { class: "muted small" }, `Module ${modNo(mod.id)} · Lesson ${l.n}`), el("div", { class: "t" }, l.title)))));
  }
  const mixed = el("div");
  v.append(el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Mixed practice"),
    el("p", { class: "small muted" }, "Ten problems from the concepts you have drilled, mixed across lessons."), mixed,
    el("button", { class: "btn", onclick: (e) => {
      // only concepts drilled before: first-time concepts come in their own lesson, not mixed (DID-11)
      const drilled = store.load().concepts;
      const pool = Object.keys(drilled).filter((c) => conceptInfo(c));
      if (!pool.length) { mixed.replaceChildren(el("p", { class: "small muted" }, "Drill a lesson first. Mixed practice uses the concepts you have drilled.")); return; }
      e.target.remove();
      drillSession(mixed, interleave(shuffle([...pool, ...pool]).slice(0, 10)), { title: "Mixed", source: "mixed" });
    } }, "Start mixed practice")));
  engine.warmUp();
}

// ---------- registration ----------
export async function register() {
  if (!(await engine.available())) return false;
  code.register();
  exam.register();
  hooks.drill = drillHook;
  hooks.derive = deriveHook;
  hooks.try = tryHook;
  hooks.worked = workedHook;
  hooks.recall = recallHook;
  playerExtras.push(lectureCheck);
  pageFixups.push((body) => liveCells(body));
  pageFixups.push((body, l) => entryTest(body, l));
  pageFixups.push((body, l) => selfCheck(body, l));
  pageFixups.push((body, l) => reflection(body, l));
  stepKinds.push((l, state) => l.concepts.length
    ? { key: "drill", label: "Drills", done: l.concepts.every((c) => (state.concepts[c]?.right || 0) > 0) } : null);
  stepKinds.push((l, state) => l.derivations.length
    ? { key: "derive", label: "Derivations", done: l.derivations.every((d) => state.derivations[d]?.done) } : null);
  progressSections.push((state) => {
    const due = store.dueConcepts().length;
    const c = Object.values(state.concepts);
    const right = c.reduce((a, e) => a + e.right, 0), wrong = c.reduce((a, e) => a + e.wrong, 0);
    return el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Drills"),
      el("p", {}, `${c.length} concepts practised · ${right} right, ${wrong} wrong · ${due} due today`),
      due ? el("button", { class: "btn", onclick: () => go("practice") }, "Review now") : null);
  });
  for (const a of document.querySelectorAll('#tabs a[data-tab="practice"]')) a.hidden = false;
  return true;
}
