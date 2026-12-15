// Module exams, fully offline. The course's own Python (gnclab.exam, in the app's Python
// engine) builds and grades every question: the same exam as `gnclab exam` on a computer.
// 10 questions: problems with fresh numbers, derivations, and statement sets to mark true or
// false. No hints and no feedback until the end; the report names the gaps and the lessons
// to re-read, never the answers. Score 0..10; a pass (7.0) opens the next module.
import { ctx, go, screen } from "./app.js";
import { el, fmt, modNo } from "./util.js";
import * as store from "./store.js";
import * as engine from "./engine.js";
import { moduleExtras } from "./learn.js";
import { sections as progressSections } from "./progress.js";

const LABEL = { drill: "problem", derive: "derivation", check: "statements" };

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
    el("p", { class: "small muted" }, "Paper and a calculator are fine. Notes and your code are not. It is the same exam as gnclab exam on a computer.")));
  const box = el("section", { class: "pad" });
  const current = openUpTo(state);
  for (const mod of ctx.course.modules) {
    const b = best(mod.id, state);
    const passed = store.examPassed(mod.id, state);
    box.append(el("button", { class: "card", onclick: () => go(`exam/${mod.id}`) },
      el("div", { class: "row" }, el("span", { class: "m-no" }, `M${modNo(mod.id)}`), el("span", { class: "t grow" }, mod.title),
        b == null ? el("span", { class: `small ${current === mod ? "" : "muted"}` }, current === mod ? "next exam" : "not taken")
          : el("span", { class: `small ${passed ? "ok" : "bad"}` }, `${passed ? "passed" : "best"} ${b.toFixed(1)}`))));
  }
  v.append(box);
}

// ---------- one exam ----------
export function exam(mid) {
  const mod = ctx.moduleById.get(mid);
  if (!mod) return go("exams");
  const v = screen({ title: `M${modNo(mid)} exam`, back: "exams" });
  const state = store.load();
  const past = store.gateExams(mid, state);
  const status = el("p", { class: "small muted engine-status pad", role: "status" });
  const off = engine.onStatus((s) => { status.textContent = s.state === "ready" || s.state === "idle" ? "" : s.text; });
  let clock = null;
  ctx.cleanup = () => { off(); clearInterval(clock); };
  const body = el("section", { class: "pad" },
    el("h2", {}, mod.title),
    el("p", {}, `10 questions from all ${mod.lessons.length} lessons. Plan about 40 minutes.`),
    el("p", { class: "small muted" }, "You see your result only at the end. \"I don't know\" gives 0 points for that question. Leaving this screen stops the exam without a score."),
    past.length ? el("p", { class: "small muted" }, `Taken ${past.length}×, best ${best(mid, state).toFixed(1)}${store.examPassed(mid, state) ? " (passed)" : ""}.`) : null,
    el("button", { class: "btn primary", onclick: () => start() }, "Start the exam"));
  v.append(body, status);
  engine.warmUp();

  async function start() {
    body.replaceChildren(el("p", { class: "muted" }, "Preparing the exam…"));
    let ex;
    try {
      ex = await engine.examStart(mid, store.load());
    } catch (e) {
      body.replaceChildren(el("p", { class: "bad" }, `The exam could not start: ${e.message}`));
      return;
    }
    const t0 = Date.now();
    const timer = el("span", { class: "small muted" });
    clock = setInterval(() => { timer.textContent = fmt((Date.now() - t0) / 1000); }, 1000);
    const card = el("div", { class: "drill" });
    body.replaceChildren(el("div", { class: "row" }, el("span", { class: "grow small muted" }, `Module ${modNo(mid)} exam`), timer), card);
    const n = ex.questions.length;
    for (const q of ex.questions) {
      const stopped = await ask(ex.token, q, n, card);
      if (stopped) { clearInterval(clock); return; }
    }
    clearInterval(clock);
    card.replaceChildren(el("p", { class: "muted" }, "Scoring…"));
    let res;
    try { res = await engine.examFinish(ex.token); } catch (e) { res = { error: e.message }; }
    if (res.error) { card.replaceChildren(el("p", { class: "bad" }, `The exam stopped: ${res.error}`)); return; }
    report(res, (Date.now() - t0) / 1000);
  }

  // One question. Resolves true if the exam had to stop.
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
        input = el("input", { type: "text", class: "answer", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "Your answer" });
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
        parts.push(el("p", { class: "small muted" }, q.hint), input);
      }
      const send = async (text) => {
        next.disabled = idk.disabled = true;
        try {
          const r = await engine.examAnswer(token, q.n, text);
          if (r.error) {
            if (/expired/.test(r.error)) { card.replaceChildren(el("p", { class: "bad" }, r.error)); resolve(true); return; }
            msg.textContent = r.error; next.disabled = idk.disabled = false; return;   // unreadable: ask again
          }
          resolve(false);
        } catch (e) { msg.textContent = e.message; next.disabled = idk.disabled = false; }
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
