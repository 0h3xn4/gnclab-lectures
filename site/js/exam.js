// Module exams, fully offline. The course's own Python (adcs_academy.exam, in the app's Python
// engine) builds and grades every question: the same exam as `adcs-academy exam` on a computer.
// 10 questions: problems with fresh numbers, derivations, and statement sets to mark true or
// false. No hints and no feedback until the end; the report names the gaps and the lessons
// to re-read, never the answers. Score 0..10; a pass (7.0) opens the next module.
import { ctx, go, here, screen, guardLeave, releaseGuard } from "./app.js";
import { confirmDialog } from "./dialog.js";
import { busyLine } from "./busy.js";
import { errorBox } from "./errors.js";
import { el, fmt, modNo } from "./util.js";
import * as store from "./store.js";
import * as engine from "./engine.js";
import { moduleExtras } from "./learn.js";
import { sections as progressSections } from "./progress.js";

const LABEL = { drill: "problem", derive: "derivation", check: "statements" };

// ---------- the running exam, saved after each answer ----------
// The exam records nothing until the last answer. So that a restart of the app (Android
// stops it in the background, e.g. while the learner uses a calculator) does not lose the
// attempt, the app keeps what rebuilds it: the seed and the progress the questions were
// built from, and the answers so far. The course's Python builds the same questions from
// the same seed; the answers are given again, then the exam goes on where it stopped.
const RUN_KEY = "adcs-academy:exam-run";
export const savedRun = () => { try { return JSON.parse(localStorage.getItem(RUN_KEY)); } catch { return null; } };
const saveRun = (run) => store.put(RUN_KEY, JSON.stringify(run));
const dropRun = () => localStorage.removeItem(RUN_KEY);

export const STOP_WORDS = {
  title: "Stop the exam?",
  text: "The exam is still running. If you stop it now, nothing is recorded and your answers in this attempt are lost.",
  keep: "Continue the exam",
  leave: "Stop the exam",
};

export function best(mid, state = store.load()) {
  const ex = store.gateExams(mid, state);
  return ex.length ? Math.max(...ex.map((e) => e.score)) : null;
}

// The first module whose exam is not passed yet: the modules after it stay closed.
export function openUpTo(state = store.load()) {
  return ctx.course.modules.find((m) => !store.examPassed(m.id, state)) || null;
}

// ---------- Exams tab ----------
export function list() {
  const v = screen({ title: "Exams" });
  const state = store.load();
  v.append(el("section", { class: "pad" },
    el("p", {}, `One exam per module, offline: 10 questions from all its lessons (problems with fresh numbers, derivations, and statements to mark true or false). No hints and no results until the end. ${store.PASS_MARK.toFixed(1)} of 10 passes the module and opens the next one.`),
    el("p", { class: "small muted" }, "Paper and a calculator are fine. Notes and your code are not. It is the same exam as adcs-academy exam on a computer.")));
  const box = el("section", { class: "pad" });
  const current = openUpTo(state);
  const mods = ctx.course.modules;
  for (const mod of mods) {
    const b = best(mod.id, state);
    const passed = store.examPassed(mod.id, state);
    const closed = current && mods.indexOf(mod) > mods.indexOf(current);   // shown outlined (style.css .locked)
    box.append(el("button", { class: `card ${closed ? "locked" : ""}`, onclick: () => go(`exam/${mod.id}`) },
      el("div", { class: "row" }, el("span", { class: "m-no" }, `M${modNo(mod.id)}`), el("span", { class: "t grow" }, mod.title),
        savedRun()?.module === mod.id ? el("span", { class: "chip next" }, "unfinished")
          : b == null ? el("span", { class: `chip ${current === mod ? "next" : ""}` }, current === mod ? "next exam" : "not taken")
          : el("span", { class: `chip ${passed ? "ok" : "bad"}` }, `${passed ? "passed" : "best"} ${b.toFixed(1)}`))));
  }
  v.append(box);
}

// ---------- one exam ----------
export function exam(mid) {
  const mod = ctx.moduleById.get(mid);
  if (!mod) return go("exams");
  const v = screen({ title: `M${modNo(mid)} exam`, back: "exams" });
  const still = here();
  const state = store.load();
  const past = store.gateExams(mid, state);
  const busy = busyLine();
  const status = el("div", { class: "pad" }, busy.node);
  const off = busy.off;
  let clock = null;
  ctx.cleanup = () => { off(); clearInterval(clock); };
  const body = el("section", { class: "pad" });
  v.append(body, status);
  const run = savedRun();
  if (run?.module === mid) {
    const n = run.answers.length;
    body.append(el("h2", {}, mod.title),
      el("p", {}, `You have an unfinished exam: ${n} of ${run.total || 10} questions answered. Resume it where you stopped, with the same questions.`),
      el("div", { class: "row buttons" },
        el("button", { class: "btn primary", onclick: () => start(run) }, "Resume the exam"),
        el("button", { class: "btn", onclick: async () => {
          if (await confirmDialog({ title: "Discard the unfinished exam?", text: "Its answers are lost. You can start a new exam with new questions.",
            keep: "Keep it", leave: "Discard it" })) { dropRun(); exam(mid); }
        } }, "Discard it")));
  } else {
    body.append(el("h2", {}, mod.title),
      el("p", {}, `10 questions from all ${mod.lessons.length} lessons. Plan about 40 minutes.`),
      el("p", { class: "small muted" }, "You see your result only at the end. \"I don't know\" gives 0 points for that question. If the app is closed, you can resume the exam where you stopped."),
      past.length ? el("p", { class: "small muted" }, `Taken ${past.length}×, best ${best(mid, state).toFixed(1)}${store.examPassed(mid, state) ? " (passed)" : ""}.`) : "",
      el("button", { class: "btn primary", onclick: () => start() }, "Start the exam"));
  }
  engine.warmUp();

  const cannotResume = (why) => {
    dropRun();
    body.replaceChildren(el("p", { class: "bad" }, `The exam cannot be resumed: ${why}`),
      el("button", { class: "btn primary", onclick: () => exam(mid) }, "Start a new exam"));
  };

  // rebuilt: the running exam is built again after Python was started again (little memory, a
  // stopped check): the same questions, the same answers.
  async function start(resume = null, rebuilt = false) {
    const other = savedRun();
    if (!resume && other && other.module !== mid) {
      const ok = await confirmDialog({ title: `Discard the unfinished Module ${modNo(other.module)} exam?`,
        text: "Only one exam can be open. Its answers are lost if you start this one.", keep: "Keep it", leave: "Discard it" });
      if (!ok) return;
    }
    const course = ctx.course.course_version || "";
    if (resume && resume.course !== course) return cannotResume("the app was updated since you started it.");
    const run = resume || { module: mid, seed: crypto.getRandomValues(new Uint32Array(1))[0], state: store.load(),
      course, answers: [], seconds: 0, started: new Date().toISOString() };
    body.replaceChildren(el("p", { class: "muted" }, rebuilt ? "Python was started again. Building the exam again…" : resume ? "Resuming the exam…" : "Preparing the exam…"));
    let ex;
    try {
      ex = await engine.examStart(mid, run.state, run.seed);
      if (!still()) return;                 // the learner left while Python started: nothing began
      if (resume) {
        if (ex.questions.length < run.answers.length) return cannotResume("the questions are not the same.");
        for (const [k, text] of run.answers.entries()) {
          const r = await engine.examAnswer(ex.token, ex.questions[k].n, text);
          if (!still()) return;
          if (r.expired) throw new Error(r.error);
          if (r.error) return cannotResume("an earlier answer was not accepted again.");
        }
      }
    } catch (e) {                           // Python stopped or failed: an unfinished exam stays saved
      if (!still()) return;
      releaseGuard();
      body.replaceChildren(errorBox({ what: resume ? "The exam could not be resumed yet. Your answers are still saved." : "The exam could not start.",
        error: e, retry: () => start(resume) }));
      return;
    }
    run.total = ex.questions.length;
    saveRun(run);
    const t0 = Date.now() - run.seconds * 1000;
    const timer = el("span", { class: "small muted" });
    const tick = () => { timer.textContent = fmt((Date.now() - t0) / 1000); };
    tick();
    clearInterval(clock);
    clock = setInterval(tick, 1000);
    guardLeave({ ask: () => confirmDialog(STOP_WORDS), onLeave: () => { clearInterval(clock); dropRun(); } });
    const card = el("div", { class: "drill" });
    body.replaceChildren(el("div", { class: "row" }, el("span", { class: "grow small muted" }, `Module ${modNo(mid)} exam`), timer), card);
    const n = ex.questions.length;
    for (const q of ex.questions.slice(run.answers.length)) {
      const given = await ask(ex.token, q, n, card);
      if (!still()) return;
      if (given === null) { clearInterval(clock); return start(run, true); }
      run.answers.push(given);
      run.seconds = Math.round((Date.now() - t0) / 1000);
      saveRun(run);
    }
    clearInterval(clock);
    card.replaceChildren(el("p", { class: "muted" }, "Scoring…"));
    let res;
    let err = null;
    try { res = await engine.examFinish(ex.token); } catch (e) { err = e; res = { error: e.message }; }
    if (!still()) return;
    if (res.expired && !rebuilt) return start(run, true);
    if (res.error) {
      releaseGuard();
      card.replaceChildren(errorBox({ what: "The exam could not be scored yet. Your answers are still saved.", error: err,
        cause: err ? undefined : res.error, next: "Go back to the exam page and resume it.", retry: () => exam(mid), retryLabel: "Back to the exam page" }));
      return;
    }
    dropRun();
    releaseGuard();
    report(res, (Date.now() - t0) / 1000);
  }

  // One question. Resolves to the answer text, or null if Python no longer knows the exam.
  function ask(token, q, total, card) {
    return new Promise((resolve) => {
      const msg = el("p", { class: "small", role: "status" });
      const next = el("button", { class: "btn primary" }, q.n < total ? "Next ›" : "Hand in");
      const idk = el("button", { class: "btn" }, "I don't know");
      let input = null, marks = null;
      const parts = [el("p", { class: "muted small" }, `Question ${q.n} of ${total} · ${LABEL[q.kind]}`),
        el("p", { class: "prompt" }, q.prompt)];
      if (q.kind === "check") {
        marks = q.statements.map(() => "?");
        const rows = q.statements.map((text, i) => {
          const btns = ["T", "F"].map((m) => el("button", {
            class: "btn small", "aria-pressed": "false", "aria-label": `${m === "T" ? "true" : "false"}: statement ${"abcd"[i]}`,
            onclick: () => {
              marks[i] = marks[i] === m ? "?" : m;
              for (const b of btns) b.setAttribute("aria-pressed", String(b.textContent === marks[i]));
            },
          }, m));
          return el("div", { class: "tf row" }, el("span", { class: "grow" }, `${"abcd"[i]}) ${text}`), ...btns);
        });
        parts.push(...rows, el("p", { class: "small muted" }, "Tap T (true) or F (false) for each statement. A statement left open counts as not known."));
      } else {
        input = el("input", { type: "text", class: "answer", autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: q.n < total ? "next" : "done", "aria-label": "Your answer" });
        input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !next.disabled) submit(); });
        parts.push(el("p", { class: "small muted" }, q.hint), input);
      }
      const send = async (text) => {
        next.disabled = idk.disabled = true;
        try {
          const r = await engine.examAnswer(token, q.n, text);
          if (r.error) {
            if (r.expired) { resolve(null); return; }
            msg.textContent = r.error; next.disabled = idk.disabled = false; return;   // unreadable: ask again
          }
          resolve(text);
        } catch (e) { msg.replaceChildren(errorBox({ what: "Your answer was not saved.", error: e, next: "Tap the button again to send it." })); next.disabled = idk.disabled = false; }
      };
      const submit = () => {
        if (marks) return send(marks.join(""));
        if (!input.value.trim()) { msg.textContent = "Type an answer, or press \"I don't know\"."; return; }
        return send(input.value);
      };
      next.onclick = submit;
      idk.onclick = () => send("?");
      card.replaceChildren(...parts, msg, el("div", { class: "row buttons" }, next, idk));
      if (input) input.focus({ preventScroll: true });
    });
  }

  function report(res, seconds) {
    store.recordExam(mid, res.score, res.kind, res.notes,
      { format: res.format, points: res.points, most: res.most, seconds: Math.round(seconds) });
    // after the exam, never during it (DID-10): what was missed comes back sooner
    for (const r of res.rows || []) {
      if (r.points >= r.most) continue;
      if (r.kind === "drill") store.recordConcept(r.id, false, undefined, { source: "exam" });
      else if (r.kind === "derive") store.deriveAgain(r.id);
    }
    const lessonById = new Map(mod.lessons.map((l) => [l.id, l]));
    const nextMod = ctx.course.modules[ctx.course.modules.indexOf(mod) + 1];
    body.replaceChildren(
      el("h2", {}, `Score ${res.score.toFixed(1)} / 10`),
      el("p", { class: res.passed ? "ok" : "bad" }, res.passed
        ? `Passed.${nextMod ? ` Module ${modNo(nextMod.id)} is open.` : ""}`
        : `Not passed yet (pass mark ${res.pass_mark.toFixed(1)}).`),
      el("p", { class: "small muted" }, `Time ${fmt(seconds)} · ${res.points} of ${res.most} points. A problem or derivation gives 2 points or 0; a statement set 2 for 4 of 4 right, 1 for 3 of 4.`),
      el("table", { class: "report" },
        el("thead", {}, el("tr", {}, el("th", {}, "#"), el("th", {}, "Topic"), el("th", {}, "Points"), el("th", {}, "Re-read"))),
        el("tbody", {}, res.rows.map((r) => {
          const l = lessonById.get(r.lesson);
          return el("tr", {},
            el("td", {}, String(r.n)), el("td", {}, r.topic),
            el("td", { class: r.points === r.most ? "ok" : "bad" }, `${r.points}/${r.most}`),
            el("td", {}, r.points === r.most || !l ? "" : el("a", { href: `#${l.id}` }, `L${l.n} ${l.title}`)));
        }))),
      res.gaps.length ? el("p", {}, "Gaps: ", res.gaps.join(", "), ". Re-read those lessons, then drill them before you try again.") : el("p", {}, "No gaps in this exam."),
      el("p", { class: "small muted" }, "The answers are not shown, so the exam stays useful next time. The drills show answers."),
      el("div", { class: "row buttons end" },
        el("button", { class: "btn", onclick: () => exam(mid) }, "Take it again"),
        el("button", { class: "btn primary", onclick: () => go(res.passed && nextMod ? nextMod.id : mid) },
          res.passed && nextMod ? `Module ${modNo(nextMod.id)} ›` : "Module overview")));
  }
}

export function register() {
  moduleExtras.push((mod, state) => {
    const b = best(mod.id, state);
    const passed = store.examPassed(mod.id, state);
    return el("button", { class: "card", onclick: () => go(`exam/${mod.id}`) },
      el("div", { class: "kicker" }, "Module exam"),
      el("div", { class: "t" }, b == null ? "Not taken yet" : `Best score ${b.toFixed(1)} / 10${passed ? " · passed" : ""}`),
      el("div", { class: "muted small" }, `10 questions, offline, results at the end. ${store.PASS_MARK.toFixed(1)} opens the next module.`));
  });
  progressSections.push((state) => {
    const ex = state.exams.filter((e) => store.GATE_KINDS.includes(e.kind ?? "oral"));
    if (!ex.length) return null;
    const passed = ctx.course.modules.filter((m) => store.examPassed(m.id, state)).length;
    return el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Exams"),
      el("p", {}, `${passed} of ${ctx.course.modules.length} modules passed · ${ex.length} exams taken`),
      el("ul", { class: "small" }, ex.slice(-5).reverse().map((e) => el("li", {},
        `${e.date} · Module ${modNo(e.module)} · ${e.score.toFixed(1)}`, e.notes ? el("span", { class: "muted" }, ` · gaps: ${e.notes}`) : null))));
  });
  for (const a of document.querySelectorAll('#tabs a[data-tab="exams"]')) a.hidden = false;
}
