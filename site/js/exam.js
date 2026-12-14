// Written exams: one per module, offline, checked by the course's own Python code.
// Like the oral exam (/examine): fresh numbers, no hints and no feedback until the end; the
// report names the gaps and the lessons to re-read, never the answers. Score 0..10, pass 7.0.
import { ctx, go, screen } from "./app.js";
import { el, fmt, modNo } from "./util.js";
import * as store from "./store.js";
import * as engine from "./engine.js";
import { moduleExtras } from "./learn.js";
import { sections as progressSections } from "./progress.js";

export const DRILLS = 6;
export const DERIVATIONS = 2;
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// Weak concepts first (low box, many wrong answers, never drilled), then the rest at random.
export function pickConcepts(mod, n = DRILLS, state = store.load()) {
  const ids = Object.keys(mod.concepts);
  const weakness = (c) => {
    const e = state.concepts[c];
    if (!e) return 1;
    return (e.wrong + 1) / (e.right + e.wrong + 2) + (e.box <= 1 ? 0.5 : 0);
  };
  const ranked = shuffle([...ids]).sort((a, b) => weakness(b) - weakness(a));
  const weak = ranked.slice(0, Math.min(2, ranked.length));
  const rest = shuffle(ranked.slice(weak.length));
  const picked = [...weak, ...rest].slice(0, n);
  while (picked.length < n && ids.length) picked.push(ids[Math.floor(Math.random() * ids.length)]);
  return shuffle(picked);
}

const lessonOf = (mod, cid) => mod.lessons.find((l) => l.concepts.includes(cid));
export const scoreOf = (points, max) => Math.round((points / max) * 100) / 10;   // 0..10, one decimal

export function best(mid) {
  const ex = store.examsOf(mid).filter((e) => e.kind === "written");
  return ex.length ? Math.max(...ex.map((e) => e.score)) : null;
}

// ---------- Exams tab ----------
export function list() {
  const v = screen({ title: "Exams" });
  v.append(el("section", { class: "pad" },
    el("p", {}, `A written exam per module: ${DRILLS} problems with fresh numbers and ${DERIVATIONS} derivations. No hints and no results until the end. Pass mark ${store.PASS_MARK.toFixed(1)} of 10.`),
    el("p", { class: "small muted" }, "Paper and a calculator are fine. Notes and your code are not. The oral part (why-questions, transfer) runs in Claude Code with /examine.")));
  const box = el("section", { class: "pad" });
  for (const mod of ctx.course.modules) {
    const b = best(mod.id);
    box.append(el("button", { class: "card", onclick: () => go(`exam/${mod.id}`) },
      el("div", { class: "row" }, el("span", { class: "m-no" }, `M${modNo(mod.id)}`), el("span", { class: "t grow" }, mod.title),
        b == null ? el("span", { class: "small muted" }, "not taken")
          : el("span", { class: `small ${b >= store.PASS_MARK ? "ok" : "bad"}` }, `best ${b.toFixed(1)}`))));
  }
  v.append(box);
}

// ---------- one exam ----------
export function exam(mid) {
  const mod = ctx.moduleById.get(mid);
  if (!mod) return go("exams");
  const v = screen({ title: `M${modNo(mid)} exam`, back: "exams" });
  const past = store.examsOf(mid).filter((e) => e.kind === "written");
  const status = el("p", { class: "small muted engine-status pad", role: "status" });
  const off = engine.onStatus((s) => { status.textContent = s.state === "ready" || s.state === "idle" ? "" : s.text; });
  ctx.cleanup = () => { off(); clearInterval(clock); };
  let clock = null;
  const body = el("section", { class: "pad" },
    el("h2", {}, mod.title),
    el("p", {}, `${DRILLS} problems and ${DERIVATIONS} derivations from all ${mod.lessons.length} lessons. Plan about 40 minutes.`),
    el("p", { class: "small muted" }, "You see your result only at the end. Leaving this screen stops the exam without a score."),
    past.length ? el("p", { class: "small muted" }, `Taken ${past.length}×, best ${best(mid).toFixed(1)}.`) : null,
    el("button", { class: "btn primary", onclick: () => start() }, "Start the exam"));
  v.append(body, status);
  engine.warmUp();

  async function start() {
    const derivs = shuffle(Object.keys(mod.derivations)).slice(0, DERIVATIONS);
    const items = [...pickConcepts(mod).map((c) => ({ kind: "drill", id: c })), ...derivs.map((d) => ({ kind: "derive", id: d }))];
    const answers = [];
    const t0 = Date.now();
    const timer = el("span", { class: "small muted" });
    clock = setInterval(() => { timer.textContent = fmt((Date.now() - t0) / 1000); }, 1000);
    const card = el("div", { class: "drill" });
    body.replaceChildren(el("div", { class: "row" }, el("span", { class: "grow small muted" }, `Module ${modNo(mid)} written exam`), timer), card);

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      card.replaceChildren(el("p", { class: "muted" }, "Preparing the question…"));
      let token = null, prompt, extra;
      if (it.kind === "drill") {
        try {
          const p = await engine.problem(it.id);
          token = p.token; prompt = p.prompt;
          extra = `Accepted: ${p.accepted}.${p.size > 1 ? ` Give ${p.size} numbers.` : ""}`;
        } catch (e) { card.replaceChildren(el("p", { class: "bad" }, `The exam stopped: ${e.message}`)); clearInterval(clock); return; }
      } else {
        const d = mod.derivations[it.id];
        prompt = d.prompt;
        extra = `Symbols: ${d.symbols.join(", ")}. Python syntax, e.g. 2*sin(phi)**2.${d.mode === "exact" ? " Checked exactly: use fractions, not decimals." : ""}`;
      }
      const ok = await new Promise((resolve) => {
        const input = el("input", { type: "text", class: "answer", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "Your answer" });
        const msg = el("p", { class: "small", role: "status" });
        const next = el("button", { class: "btn primary" }, i + 1 < items.length ? "Next ›" : "Hand in");
        const pass = el("button", { class: "btn" }, "I don't know");
        const submit = async () => {
          if (!input.value.trim()) { msg.textContent = "Type an answer, or press \"I don't know\"."; return; }
          next.disabled = true;
          try {
            if (it.kind === "drill") {
              const r = await engine.answer(token, input.value);
              if (r.error) { msg.textContent = r.error; next.disabled = false; return; }   // unreadable: ask again
              resolve(r.ok);
            } else {
              const r = await engine.derive(it.id, input.value);
              if (!r.recorded) { msg.textContent = r.message; next.disabled = false; return; }
              resolve(r.ok);
            }
          } catch (e) { msg.textContent = e.message; next.disabled = false; }
        };
        next.onclick = submit;
        pass.onclick = () => { if (token) engine.skip(token).catch(() => {}); resolve(false); };
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
        card.replaceChildren(
          el("p", { class: "muted small" }, `Question ${i + 1} of ${items.length}${it.kind === "derive" ? " · derivation" : ""}`),
          el("p", { class: "prompt" }, prompt), el("p", { class: "small muted" }, extra),
          input, msg, el("div", { class: "row buttons" }, next, pass));
        input.focus({ preventScroll: true });
      });
      answers.push({ ...it, ok });
    }
    clearInterval(clock);
    report(answers, (Date.now() - t0) / 1000);
  }

  function report(answers, seconds) {
    const points = answers.reduce((a, x) => a + (x.ok ? 2 : 0), 0);
    const score = scoreOf(points, 2 * answers.length);
    const passed = score >= store.PASS_MARK;
    const rows = answers.map((a, i) => {
      const lesson = a.kind === "drill" ? lessonOf(mod, a.id) : mod.lessons.find((l) => l.id === mod.derivations[a.id].lesson);
      const topic = a.kind === "drill" ? mod.concepts[a.id].title : `Derivation ${a.id.split(".")[1]}`;
      return { i: i + 1, topic, ok: a.ok, lesson };
    });
    const gaps = [...new Set(rows.filter((r) => !r.ok).map((r) => r.topic))];
    store.recordExam(mid, score, "written", gaps.join(", "));
    body.replaceChildren(
      el("h2", {}, `Score ${score.toFixed(1)} / 10`),
      el("p", { class: passed ? "ok" : "bad" }, passed ? "Passed." : `Not passed yet (pass mark ${store.PASS_MARK.toFixed(1)}).`),
      el("p", { class: "small muted" }, `Time ${fmt(seconds)}. Each question gives 2 points or 0.`),
      el("table", { class: "report" },
        el("thead", {}, el("tr", {}, el("th", {}, "#"), el("th", {}, "Topic"), el("th", {}, "Points"), el("th", {}, "Re-read"))),
        el("tbody", {}, rows.map((r) => el("tr", {},
          el("td", {}, String(r.i)), el("td", {}, r.topic), el("td", { class: r.ok ? "ok" : "bad" }, r.ok ? "2" : "0"),
          el("td", {}, r.ok || !r.lesson ? "" : el("a", { href: `#${r.lesson.id}` }, `L${r.lesson.n} ${r.lesson.title}`)))))),
      gaps.length ? el("p", {}, "Gaps: ", gaps.join(", "), ". Re-read the lesson, then drill it before you try again.") : el("p", {}, "No gaps in this exam."),
      el("p", { class: "small muted" }, "The answers are not shown, so the exam stays useful next time. The drills show answers."),
      el("div", { class: "row buttons end" },
        el("button", { class: "btn", onclick: () => exam(mid) }, "Take it again"),
        el("button", { class: "btn primary", onclick: () => go(mid) }, "Module overview")));
  }
}

export function register() {
  moduleExtras.push((mod) => {
    const b = best(mod.id);
    return el("button", { class: "card", onclick: () => go(`exam/${mod.id}`) },
      el("div", { class: "kicker" }, "Written exam"),
      el("div", { class: "t" }, b == null ? "Not taken yet" : `Best score ${b.toFixed(1)} / 10 ${b >= store.PASS_MARK ? "· passed" : ""}`),
      el("div", { class: "muted small" }, `${DRILLS} problems, ${DERIVATIONS} derivations, results at the end.`));
  });
  progressSections.push((state) => {
    const ex = state.exams.filter((e) => e.kind === "written");
    if (!ex.length) return null;
    const passed = new Set(ex.filter((e) => e.score >= store.PASS_MARK).map((e) => e.module));
    return el("section", { class: "pad" }, el("h2", { class: "kicker" }, "Exams"),
      el("p", {}, `${passed.size} of ${ctx.course.modules.length} modules passed · ${ex.length} written exams taken`),
      el("ul", { class: "small" }, ex.slice(-5).reverse().map((e) => el("li", {},
        `${e.date} · Module ${modNo(e.module)} · ${e.score.toFixed(1)}`, e.notes ? el("span", { class: "muted" }, ` · gaps: ${e.notes}`) : null))));
  });
  for (const a of document.querySelectorAll('#tabs a[data-tab="exams"]')) a.hidden = false;
}
