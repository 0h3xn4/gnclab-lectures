"""The app's bridge to the course's Python code (runs in Pyodide, in a Web Worker).

The app calls these functions through site/js/engine-worker.js. Every check
uses the course's own code (adcs_academy.answers, adcs_academy.derive, the drill
generators), so the app and `adcs-academy` on a computer accept the same answers.
Progress is not written here: the app records results itself.

Answers stay on the Python side until the learner has answered: new_problem
returns a token, not the answer.
"""
from __future__ import annotations

import base64
import contextlib
import io
import itertools
import secrets
import signal

import numpy as np

from adcs_academy import answers, content
from adcs_academy import derive as _derive
from adcs_academy import safeparse

# Python in a browser has no timers. Some graders (M03 L3) set one to stop an endless loop: here it
# does nothing, and the app's own time limit (engine.js) stops the loop.
if not hasattr(signal, "setitimer"):
    signal.ITIMER_REAL = getattr(signal, "ITIMER_REAL", 0)
    signal.setitimer = lambda *_a: (0.0, 0.0)

_problems: dict[str, object] = {}
_count = itertools.count()

# Packages the app can load on first use (set by engine-worker.js). A missing one is raised,
# not reported, so that the worker loads it and runs the call again.
LOADABLE: set[str] = set()


def _reraise_if_loadable(exc: Exception) -> None:
    if isinstance(exc, ModuleNotFoundError) and (exc.name or "").split(".")[0] in LOADABLE:
        raise exc


# ---------------------------------------------------------------- drills

def new_problem(concept_id: str, seed: int | None = None) -> dict:
    """A fresh problem of a concept. Returns what the learner sees and a token."""
    concept = content.concept(concept_id)
    rng = np.random.default_rng(seed)
    kind = int(rng.integers(0, len(concept.generators)))
    p = concept.generators[kind](rng)
    size = int(np.atleast_1d(p.answer).size)
    token = f"p{next(_count)}-{secrets.token_hex(4)}"
    _problems[token] = p
    if len(_problems) > 200:
        _problems.pop(next(iter(_problems)))
    each = " for each component" if size > 1 else ""
    return {"token": token, "concept": concept.id, "kind": kind, "title": concept.title, "prompt": p.prompt,
            "size": size, "unit": p.unit, "accepted": answers.tolerance_text(p.atol, p.rtol, p.unit) + each}


def _reveal(p) -> dict:
    unit = f" {p.unit}" if p.unit else ""
    extra = "  (or its negative)" if p.sign_ambiguous else ""
    return {"expected": answers.fmt(p.answer, p.atol, p.rtol) + unit + extra, "why": p.why}


def check_answer(token: str, text: str) -> dict:
    """{"error": ...} if the text cannot be read (not scored), else {"ok": bool, "expected", "why"}."""
    p = _problems.get(token)
    if p is None:
        return {"error": "This problem has expired. Take a new one.", "expired": True}
    try:
        given = answers.parse(text)
    except answers.AnswerError as exc:
        return {"error": f"{exc}. Type a number or a vector like 0.1, 0.2, 0.3."}
    size = int(np.atleast_1d(p.answer).size)
    if given.size != size:
        return {"error": f"Give {size} number{'s' if size > 1 else ''}; you gave {given.size}."}
    ok = answers.matches(given, p.answer, p.atol, p.rtol, p.sign_ambiguous, p.period)
    _problems.pop(token, None)
    return {"ok": bool(ok), **_reveal(p)}


def skip_problem(token: str) -> dict:
    p = _problems.pop(token, None)
    return _reveal(p) if p is not None else {"expected": "", "why": "", "expired": True}


# ---------------------------------------------------------------- worked examples

_worked: dict[str, object] = {}


def worked_round(lesson_id: str, round_no: int, seed: int | None = None) -> dict:
    """One fading round of a lesson's worked example (DID-06): new numbers, the first
    steps shown, the last ``round_no`` steps asked. The values stay in Python.
    ``html``: the round laid out like the full example (worked_view), with an empty
    slot for each asked step."""
    from adcs_academy import worked
    import worked_view
    ex = worked.example(lesson_id, seed)
    hidden = worked.hidden_steps(ex, int(round_no))
    token = f"w{next(_count)}-{secrets.token_hex(4)}"
    _worked[token] = ex
    if len(_worked) > 50:
        _worked.pop(next(iter(_worked)))
    data = worked.as_dict(ex, hidden)
    return {"token": token, "title": ex.title, "concept": ex.concept, "steps": data["steps"],
            "html": worked_view.example_html(data, title=False)}


def worked_check(token: str, n: int, text: str | None) -> dict:
    """Check step ``n`` (1-based). text None = skip. {"error"} if not readable, else
    {"ok": bool|None, "html": the step's work and result, laid out}."""
    from adcs_academy import worked
    import worked_view
    ex = _worked.get(token)
    if ex is None:
        return {"error": "This example has expired. Start a new round.", "expired": True}
    st = ex.steps[int(n) - 1]
    if st.value is None:
        return {"error": "This step has no answer."}
    shown = {"html": worked_view.solution_html(worked.step_solution(st))}
    if text is None:
        return {"ok": None, **shown}
    try:
        given = answers.parse(text)
    except answers.AnswerError as exc:
        return {"error": f"{exc}. Type a number or a vector like 0.1, 0.2, 0.3."}
    size = int(np.atleast_1d(st.value).size)
    if given.size != size:
        return {"error": f"Give {size} number{'s' if size > 1 else ''}; you gave {given.size}."}
    return {"ok": bool(answers.matches(given, st.value, st.atol, st.rtol)), **shown}


# ---------------------------------------------------------------- derivations

def check_derivation(item_id: str, expr: str) -> dict:
    """{"ok": bool, "message": str, "recorded": bool}. Never shows the target.

    The same rules as adcs_academy.derive.derive: a try that cannot be read, or
    that uses decimals in an exact item, is not recorded.
    """
    item = content.derivation(item_id)
    if not expr.strip() or expr.strip() == "...":
        return {"ok": False, "recorded": False, "message": "Type your final expression."}
    if item.mode == "exact":
        try:
            if _derive._has_decimals(_derive._parse(expr, item.symbols)):
                return {"ok": False, "recorded": False,
                        "message": "This item is checked exactly. Use exact fractions such as z/24, "
                                   "not decimals such as 0.0417*z. This try is not recorded."}
        except safeparse.ParseError:
            pass
    try:
        ok = _derive.is_correct(item.id, expr)
    except safeparse.ParseError as exc:
        return {"ok": False, "recorded": False,
                "message": f"Could not read the expression: {exc}. This try is not recorded."}
    except (ValueError, TypeError, AttributeError, KeyError, OverflowError, ZeroDivisionError,
            Exception) as exc:  # noqa: BLE001 - sympy raises many types; none may stop the app
        return {"ok": False, "recorded": False,
                "message": f"Could not evaluate the expression ({type(exc).__name__}). Check the "
                           "brackets and the function names. This try is not recorded."}
    if ok:
        return {"ok": True, "recorded": True, "message": "Correct."}
    hint = " (Exact mode: give the truncated polynomial, not the closed form.)" if item.mode == "exact" else ""
    return {"ok": False, "recorded": True,
            "message": f"Not equal to the expected result. Check signs, factors of 2 and the convention.{hint} "
                       "A wrong try is a normal step: try again, there is no penalty."}


# ---------------------------------------------------------------- explorers ("See it" cells)

_explorers: dict[str, tuple] = {}


def _png(fig, state: dict | None) -> bytes:
    """The figure as PNG. With ``state`` (one per live explorer), the picture keeps one size
    while a slider moves (the course's adcs_academy.viz._render_png: a box that only grows), so the
    sliders below it do not jump. Course versions without it: savefig with "tight"."""
    try:
        from adcs_academy.viz import _render_png
    except ImportError:
        _render_png = None
    if state is not None and _render_png is not None:
        return _render_png(fig, state, dpi=90)[0]
    img = io.BytesIO()
    fig.savefig(img, format="png", dpi=90, bbox_inches="tight")
    return img.getvalue()


def _capture(fn, kwargs: dict, state: dict | None = None) -> list[dict]:
    """Run fn and return its printed text and figures, in order. ``state`` keeps the picture
    sizes and text lengths of a live explorer between redraws (see _png)."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    outs: list[dict] = []
    buf = io.StringIO()
    n_img = n_txt = 0

    def flush():
        nonlocal n_txt
        text = buf.getvalue()
        if text.strip():
            text = text.rstrip()
            if state is not None:       # pad to the most lines so far: what is below stays put
                lines = state.setdefault("lines", {})
                n = text.count("\n")
                lines[n_txt] = max(lines.get(n_txt, 0), n)
                text += "\n" * (lines[n_txt] - n)
                n_txt += 1
            outs.append({"type": "text", "text": text})
        buf.seek(0)
        buf.truncate()

    def show(*_a, **_k):
        nonlocal n_img
        flush()
        for num in plt.get_fignums():
            sub = None if state is None else state.setdefault("figures", {}).setdefault(n_img, {})
            png = _png(plt.figure(num), sub)
            outs.append({"type": "image", "png": base64.b64encode(png).decode()})
            n_img += 1
        plt.close("all")

    old_show = plt.show
    plt.show = show
    try:
        with contextlib.redirect_stdout(buf):
            fn(**kwargs)
        show()
    except Exception as exc:  # noqa: BLE001 - shown to the learner
        _reraise_if_loadable(exc)
        flush()
        plt.close("all")
        outs.append({"type": "error", "text": f"{type(exc).__name__}: {exc}"})
    finally:
        plt.show = old_show
    return outs


def _names_from(cells: list[str]) -> dict:
    """A namespace with what the cells above import, as in the lesson's notebook: a later
    cell often uses a function that the first one imported. Only the imports run."""
    import ast
    ns: dict = {"__name__": "__main__"}
    for code in cells:
        try:
            tree = ast.parse(code)
        except SyntaxError:
            continue
        for node in tree.body:
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                try:
                    exec(compile(ast.Module([node], []), "<cell>", "exec"), ns)
                except Exception as exc:  # noqa: BLE001 - the cell itself then says what is missing
                    _reraise_if_loadable(exc)
    return ns


def run_cell(code: str, before: list[str] | None = None) -> dict:
    """Run a "See it" cell. An explorer (interact) returns its controls and a token.
    ``before``: the code of the cells above it."""
    import ipywidgets

    found: list = []
    ipywidgets.host = lambda fn, controls: found.append((fn, controls))
    ns = _names_from(before or [])
    try:
        outs = _capture(lambda: exec(compile(code, "<cell>", "exec"), ns), {})
    finally:
        ipywidgets.host = None
    if not found:
        return {"outputs": outs, "controls": []}
    fn, controls = found[0]
    token = f"x{next(_count)}-{secrets.token_hex(4)}"
    state: dict = {}
    _explorers[token] = (fn, controls, state)
    while len(_explorers) > 20:
        _explorers.pop(next(iter(_explorers)))
    values = {name: c.value for name, c in controls.items()}
    return {"token": token, "controls": [c.spec(name) for name, c in controls.items()],
            "outputs": outs + _capture(fn, values, state)}


def update_explorer(token: str, values: dict) -> dict:
    """New outputs, or {"expired": True} when Python was started again since run_cell."""
    if token not in _explorers:
        return {"outputs": [], "expired": True}
    fn, controls, state = _explorers[token]
    kwargs = {}
    for name, c in controls.items():
        v = values.get(name, c.value)
        kwargs[name] = bool(v) if c.kind == "bool" else int(v) if c.kind == "int" else float(v)
    return {"outputs": _capture(fn, kwargs, state)}


# ---------------------------------------------------------------- code exercises (graders)

def _root():
    import os
    from pathlib import Path
    return Path(os.environ.get("ADCS_ACADEMY_ROOT", "."))


def _write_workspace(module_id: str, code: str) -> str:
    """Write the learner's code where the graders import it; return the module name."""
    import importlib
    import sys

    rel = content.module(module_id).extra["workspace"]          # workspace/m01_attitude.py
    path = _root() / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(code, encoding="utf-8")
    for name in list(sys.modules):                              # fresh code and fresh graders
        if name == "workspace" or name.startswith(("workspace.", "graders")):
            del sys.modules[name]
    importlib.invalidate_caches()
    return rel.removesuffix(".py").replace("/", ".")


def run_grader(lesson_id: str, code: str) -> dict:
    """Run the lesson's grader (pytest + adcs_academy.pytest_plugin, as `adcs-academy check`) on the code.

    Returns {"results": [{title, ok, message, skipped?}], "passed", "total", "load_error"}.
    """
    import os

    import pytest

    from adcs_academy import pytest_plugin as plugin

    lesson = content.lesson(lesson_id)
    name = _write_workspace(lesson.id.split(".")[0], code)
    plugin._results.clear()
    plugin._collected.clear()
    plugin._titles.clear()
    root = _root()
    os.environ["ADCS_ACADEMY_RESULTS"] = "/tmp/adcs-academy-results.json"
    os.environ["ADCS_ACADEMY_WORKSPACE"] = name
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        pytest.main([str(root / lesson.grader), "-q", "-p", "adcs_academy.pytest_plugin", "-p", "no:cacheprovider",
                     "--rootdir", str(root), "-c", os.devnull, "--tb=no", "--no-header", "--capture=sys",
                     "-W", "ignore::DeprecationWarning"])
    results = [{k: r[k] for k in ("title", "ok", "message", "skipped") if k in r} for r in plugin._results]
    load_error = any(r.get("collect_error") for r in plugin._results)
    scored = [r for r in plugin._results if not r.get("skipped") and not r.get("collect_error")]
    return {"results": results, "passed": sum(r["ok"] for r in scored), "total": len(scored),
            "load_error": load_error, "output": "\n".join(out.getvalue().strip().splitlines()[-8:])}


def run_own_cell(module_id: str, code: str, cell: str, before: list[str] | None = None) -> dict:
    """A "See it — with your own code" cell, run with the learner's code."""
    _write_workspace(module_id, code)
    return run_cell(cell, before)


# ---------------------------------------------------------------- module exams

# The offline module exam is the course's own adcs_academy.exam: the same questions, rules and
# scoring as `adcs-academy exam` on a computer. Answers stay here until the end; the page sees
# only the public questions, "noted" or an error, and at the end the report (gaps and
# lessons, never answers). The app records the result itself (kind "exam").
_exams: dict[str, dict] = {}


def exam_start(module_id: str, state_json: str | None = None, seed: int | None = None) -> dict:
    """A new exam. ``state_json`` is the app's progress (to aim at weak concepts)."""
    import json
    import time

    from adcs_academy import exam, state
    mod = content.module(module_id)
    st = json.loads(state_json) if state_json else {}
    questions = exam.build(mod.id, st=st, seed=seed)
    token = f"e{next(_count)}-{secrets.token_hex(4)}"
    _exams[token] = {"module": mod.id, "questions": questions, "points": {},
                     "t0": time.monotonic()}
    while len(_exams) > 5:
        _exams.pop(next(iter(_exams)))
    kinds = [q.kind for q in questions]
    return {"token": token, "module": mod.id, "title": mod.title,
            "questions": [q.public() for q in questions], "pass_mark": state.PASS_MARK,
            "counts": {k: kinds.count(k) for k in ("drill", "derive", "check")},
            "points_each": exam.POINTS, "kind": exam.KIND, "format": exam.FORMAT}


def exam_answer(token: str, n: int, text: str) -> dict:
    """{"error": ...} if the answer cannot be read (ask again), else {"noted": True}."""
    from adcs_academy import exam
    e = _exams.get(token)
    if e is None:
        return {"error": "This exam has expired. Start it again.", "expired": True}
    q = next((q for q in e["questions"] if q.n == int(n)), None)
    if q is None:
        return {"error": f"No question {n} in this exam."}
    try:
        e["points"][q.n] = exam.grade(q, text)
    except exam.Unreadable as exc:
        return {"error": f"{exc}. Not scored; try again."}
    except Exception as exc:  # noqa: BLE001 - never let one answer stop the exam
        _reraise_if_loadable(exc)
        return {"error": f"Could not check this answer ({type(exc).__name__}). Try again."}
    return {"noted": True}


def exam_finish(token: str) -> dict:
    """The result: score, verdict, rows (topic, points, lesson), gaps, notes."""
    import time

    from adcs_academy import exam
    e = _exams.get(token)
    if e is None:
        return {"error": "This exam has expired. Start it again.", "expired": True}
    missing = [q.n for q in e["questions"] if q.n not in e["points"]]
    if missing:
        return {"error": f"Questions not answered yet: {', '.join(map(str, missing))}."}
    _exams.pop(token, None)
    res = exam.result(e["module"], e["questions"], [e["points"][q.n] for q in e["questions"]])
    res["seconds"] = round(time.monotonic() - e["t0"])
    return res


# ---------------------------------------------------------------- self-test (emulator check)

def selftest() -> dict:
    """Every drill generator makes a problem whose own answer is accepted, every derivation
    target is accepted by the checker. Returns counts and failures, never answers."""
    failures, problems, derivs = [], 0, 0
    for mod in content.MODULES.values():
        for concept in mod.concepts.values():
            for k, gen in enumerate(concept.generators):
                try:
                    p = gen(np.random.default_rng(k))
                    text = answers.fmt(p.answer, p.atol, p.rtol).strip("[]")
                    if not answers.matches(answers.parse(text), p.answer, p.atol, p.rtol,
                                           p.sign_ambiguous, p.period):
                        failures.append(f"{concept.id}#{k}: printed answer not accepted")
                    problems += 1
                except Exception as exc:  # noqa: BLE001
                    _reraise_if_loadable(exc)
                    failures.append(f"{concept.id}#{k}: {type(exc).__name__}: {exc}")
        for d in mod.derivations.values():
            try:
                if not check_derivation(d.id, d.target)["ok"]:
                    failures.append(f"{d.id}: target not accepted")
                if check_derivation(d.id, "1 + 12345*" + d.symbols[0])["ok"]:
                    failures.append(f"{d.id}: a wrong expression was accepted")
                derivs += 1
            except Exception as exc:  # noqa: BLE001
                _reraise_if_loadable(exc)
                failures.append(f"{d.id}: {type(exc).__name__}: {exc}")
    exams = 0
    for mod in content.MODULES.values():
        try:
            started = exam_start(mod.id, None, 1)
            for q in started["questions"]:
                if "error" in exam_answer(started["token"], q["n"], "?"):
                    failures.append(f"exam {mod.id}: question {q['n']} refused '?'")
            res = exam_finish(started["token"])
            if res.get("score") != 0.0 or len(res.get("rows", [])) != len(started["questions"]):
                failures.append(f"exam {mod.id}: unexpected result")
            exams += 1
        except Exception as exc:  # noqa: BLE001
            _reraise_if_loadable(exc)
            failures.append(f"exam {mod.id}: {type(exc).__name__}: {exc}")
    return {"generators": problems, "derivations": derivs, "exams": exams, "failures": failures}
