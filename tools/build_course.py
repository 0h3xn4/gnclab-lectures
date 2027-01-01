#!/usr/bin/env python3
"""Build the app's course bundle from the course repository.

Usage: python3 tools/build_course.py <course repo> <site dir> [--no-cells]

Reads the course (adcs-academy: adcs_academy/content, lessons/, projects/)
and writes into <site dir>/course/:

- course.json: modules, lessons, concepts, derivation prompts, projects;
- mNN/LN.html: the lesson page (Markdown to HTML, maths rendered with KaTeX
  at build time, "See it" figures pre-rendered);
- mNN/LN-K.png: those figures;
- mNN/project.html: the module project brief.

The course's Python package must be importable (run with the course
installed, or with <course repo> on PYTHONPATH and its dependencies
installed). Node and tools/katex (npm ci) render the maths.

The page HTML keeps the lesson text. Parts that only make sense in a
terminal or notebook become placeholders that the app fills:
<div class="hook" data-hook="check|derive|drill|try|worked|recall" data-lesson="mNN.LN">
(try: a quick check after a Read subsection, data-concepts="id,id").
"""
from __future__ import annotations

import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from markdown_it import MarkdownIt

TOOLS = Path(__file__).resolve().parent
SHIM = TOOLS / "pyshim"
KATEX = TOOLS / "katex"
CELL_TIMEOUT = 600

SECTION_KINDS = [
    ("see it — with your own code", "see-own"),
    ("see it", "see"),
    ("read", "read"),
    ("do it", "do"),
    ("derive it", "derive"),
    ("drill it", "drill"),
    ("check yourself", "check"),
    ("go deeper", "deeper"),
    ("sources", "sources"),
]


def worked_hook(lesson_id: str) -> str:
    """The worked example of a lesson (seed 0), laid out as HTML, and a hook for the rounds."""
    from adcs_academy import worked  # noqa: E402  (the course package)
    sys.path.insert(0, str(TOOLS / "pyapp"))
    import worked_view  # noqa: E402  (the same layout as the rounds in the app)
    body = worked_view.example_html(worked.as_dict(worked.example(lesson_id, worked.FULL_SEED)))
    return (f'<div class="hook worked" data-hook="worked" data-lesson="{html.escape(lesson_id)}">'
            f'<div class="worked-full">{body}</div></div>')


def section_kind(heading: str) -> str:
    h = heading.lower().replace("-", "—")
    for prefix, kind in SECTION_KINDS:
        if h.startswith(prefix):
            return kind
    return "other"


# ---------------------------------------------------------------- maths

_FENCE = re.compile(r"^(```|~~~)")
_INLINE = re.compile(r"(`+)(.+?)\1|\$\$(.+?)\$\$|(?<![\\$])\$(?!\s)((?:[^$\n]|\n(?!\s*\n))+?)(?<!\\)\$(?!\d)", re.S)


def protect_math(md: str, store: list) -> str:
    """Replace $...$ and $$...$$ (outside code) with placeholders; keep the TeX in store."""
    out, chunk, in_fence = [], [], False

    def flush():
        text = "\n".join(chunk)
        chunk.clear()

        def sub(m):
            if m.group(1):                   # inline code: keep
                return m.group(0)
            display = m.group(3) is not None
            tex = (m.group(3) if display else m.group(4)).strip()
            store.append({"tex": tex, "display": display})
            return f"\ue000M{len(store) - 1}\ue001"
        out.append(_INLINE.sub(sub, text))

    for line in md.split("\n"):
        if _FENCE.match(line.strip()):
            if not in_fence:
                flush()
            in_fence = not in_fence
            out.append(line)
            continue
        (out if in_fence else chunk).append(line)
    flush()
    return "\n".join(out)


def render_math(items: list) -> list[str]:
    if not items:
        return []
    res = subprocess.run(["node", str(KATEX / "render.cjs")], input=json.dumps(items),
                         capture_output=True, text=True, check=False)
    if res.returncode:
        raise SystemExit(f"KaTeX could not render some maths:\n{res.stderr}")
    return json.loads(res.stdout)


# ---------------------------------------------------------------- markdown

_MD = MarkdownIt("commonmark").enable("table")


def md_to_html(md: str) -> str:
    """CommonMark with tables, as GitHub and JupyterLab show the same files. (Python-Markdown,
    used before, wants nested lists indented by 4 spaces: with 3 it ran them together.)"""
    return _MD.render(md).strip()


def about_page(md: str) -> tuple[str, str]:
    """docs/sources.md and docs/disclaimer.md of the course as (title, HTML). The app never opens
    a web page, so only the links between the two pages stay links."""
    title, body = md.split("\n", 1)

    def link(m: re.Match) -> str:
        page = re.fullmatch(r"(sources|disclaimer)\.md(#.*)?", m[1])
        if page:
            return f'<a href="#about/{page[1]}">{m[2]}</a>'
        return m[2] + (f" ({m[1].split('://')[1]})" if "/issues/" in m[1] else "")
    body = re.sub(r"\*\*On this page:\*\*.*?\n\n", "", body, flags=re.S)   # links inside the page
    return title.lstrip("# ").strip(), re.sub(r'<a href="([^"]*)">(.*?)</a>', link, md_to_html(body), flags=re.S)


_CODE_BLOCK = re.compile(r"^```(\w*)\n(.*?)^```\s*$", re.M | re.S)


def split_sections(text: str) -> tuple[str, list[tuple[str, str]]]:
    head, sections, cur = [], [], None
    for line in text.split("\n"):
        if line.startswith("## "):
            cur = (line[3:].strip(), [])
            sections.append(cur)
        elif cur is None:
            head.append(line)
        else:
            cur[1].append(line)
    return "\n".join(head), [(h, "\n".join(body)) for h, body in sections]


def clean_code(code: str) -> str:
    lines = [ln for ln in code.split("\n") if not ln.strip().startswith("%")]
    return "\n".join(lines).strip("\n")


def lesson_page(lesson, md: str, run_cells, math: list, img_prefix: str = "") -> tuple[str, dict]:
    """HTML of one lesson (math still as placeholders) and facts for course.json."""
    md = protect_math(md, math)
    head, sections = split_sections(md)
    info = {"work": "", "cells": 0}
    m = re.search(r"\*\*Work:\*\*\s*([^·\n]+)", head)
    if m:
        info["work"] = m.group(1).strip()
    head_lines = [ln for ln in head.split("\n")
                  if not ln.startswith("# ") and "**Read:**" not in ln and ln.strip() != "---"]
    parts = [f'<section class="sec sec-head">{md_to_html(chr(10).join(head_lines))}</section>']

    cells: list[str] = []
    cell_slots = []
    for heading, body in sections:
        kind = section_kind(heading)
        body = "\n".join(ln for ln in body.split("\n") if ln.strip() != "---"
                          and "`adcs-academy selfcheck " not in ln and "`adcs-academy reflect " not in ln
                          and not ln.startswith("After the lesson (optional):"))   # the app has its own UI
        # the card of the recall hook says this itself
        body = re.sub(r"^\*\*Recall first\.\*\*[^\n]*(?:\n[^\n]+)*\n+(?=```python\nfrom adcs_academy import recall\b)", "", body, flags=re.M)
        hooks: list[str] = []

        def code_sub(mm):
            lang, code = mm.group(1), mm.group(2)
            code = clean_code(code)
            if lang == "python" and re.search(r"\bcheck\(", code) and "from adcs_academy import" in code:
                hooks.append(f'<div class="hook" data-hook="check" data-lesson="{lesson.id}"></div>')
            elif lang == "python" and "from adcs_academy import try_it" in code:
                # quick check after a Read subsection (DID-04): one drill problem per concept
                ids = [i for args in re.findall(r"try_it\(([^)]*)\)", code)
                       for i in re.findall(r"[\"']([^\"']+)[\"']", args)]
                hooks.append(f'<div class="hook" data-hook="try" data-lesson="{lesson.id}" '
                             f'data-concepts="{html.escape(",".join(ids))}"></div>')
            elif lang == "python" and "from adcs_academy import recall" in code:
                # recall first (DID-03): one problem per concept that the lesson builds on
                from adcs_academy.drills import prerequisites  # noqa: E402  (the course package)
                for lid in re.findall(r"recall\(\s*[\"']([^\"']+)[\"']", code):
                    hooks.append(f'<div class="hook" data-hook="recall" data-lesson="{html.escape(lid)}" '
                                 f'data-concepts="{html.escape(",".join(prerequisites(lid)))}"></div>')
            elif lang == "python" and "from adcs_academy import worked_example" in code:
                # worked example with fading (DID-06): the full example is static text; the
                # rounds with new numbers run in Python on the phone
                for lid in re.findall(r"worked_example\(\s*[\"']([^\"']+)[\"']", code):
                    hooks.append(worked_hook(lid))
            elif lang == "python" and re.search(r"\bderive\(", code):
                hooks.append(f'<div class="hook" data-hook="derive" data-lesson="{lesson.id}"></div>')
            elif lang == "python" and kind in ("see", "see-own"):
                own = kind == "see-own" or "workspace" in code
                idx = len(cell_slots)
                cell_slots.append({"code": code, "own": own})
                if not own:
                    cells.append(code)
                hooks.append(f"\ue000CELL{idx}\ue001")
            else:
                hooks.append(f'<pre><code class="language-{lang or "text"}">{html.escape(code)}</code></pre>')
            return f"\n\n\ue000H{len(hooks) - 1}\ue001\n\n"

        if kind == "drill":
            body_html = f'<div class="hook" data-hook="drill" data-lesson="{lesson.id}"></div>'
        else:
            body_html = md_to_html(_CODE_BLOCK.sub(code_sub, body))
            body_html = re.sub(r"<p>\ue000H(\d+)\ue001</p>|\ue000H(\d+)\ue001",
                               lambda mm: hooks[int(mm.group(1) or mm.group(2))], body_html)
        title = md_to_html(heading).removeprefix("<p>").removesuffix("</p>")
        parts.append(f'<section class="sec sec-{kind}" data-kind="{kind}"><h2>{title}</h2>{body_html}</section>')

    outputs = run_cells(cells) if cells else []
    page = "\n".join(parts)
    run_idx = 0

    def cell_html(mm):
        nonlocal run_idx
        slot = cell_slots[int(mm.group(1))]
        code = f'<details class="code"><summary>Code</summary><pre><code class="language-python">{html.escape(slot["code"])}</code></pre></details>'
        if slot["own"]:
            return (f'<figure class="cell own" data-cell="{mm.group(1)}">{code}'
                    '<div class="out note">This cell runs your own code from the exercise.</div></figure>')
        outs = outputs[run_idx] if run_idx < len(outputs) else []
        run_idx += 1
        rendered = []
        for o in outs:
            if o["type"] == "image":
                # width and height reserve the figure's space before it loads, so the page
                # does not jump while the learner reads further down (lazy loading)
                size = f' width="{o["width"]}" height="{o["height"]}"' if o.get("width") else ""
                rendered.append(f'<img src="{img_prefix}{o["file"]}" alt="Figure"{size} loading="lazy">')
            elif o["type"] == "text":
                rendered.append(f'<pre class="out-text">{html.escape(o["text"])}</pre>')
        return (f'<figure class="cell" data-cell="{mm.group(1)}">{code}'
                f'<div class="out">{"".join(rendered)}</div></figure>')

    page = re.sub(r"\ue000CELL(\d+)\ue001", cell_html, page)
    for kind in ("check", "derive", "drill"):     # one placeholder of each kind per lesson
        tag = f'<div class="hook" data-hook="{kind}" data-lesson="{lesson.id}"></div>'
        first = page.find(tag)
        if first >= 0:
            page = page[:first + len(tag)] + page[first + len(tag):].replace(tag, "")
    info["cells"] = len(cell_slots)
    info["cell_errors"] = [o["text"].splitlines()[-1] for outs in outputs for o in outs if o["type"] == "error"]
    return page, info


def make_cell_runner(course: Path, out_dir: Path, prefix: str, enabled: bool):
    def run(cells: list[str]) -> list:
        if not enabled:
            return [[] for _ in cells]
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(cells, f)
        env = dict(os.environ, MPLBACKEND="Agg",
                   PYTHONPATH=os.pathsep.join([str(SHIM), str(course), os.environ.get("PYTHONPATH", "")]))
        try:
            res = subprocess.run([sys.executable, str(TOOLS / "run_cells.py"), f.name, str(out_dir), prefix],
                                 capture_output=True, text=True, env=env, timeout=CELL_TIMEOUT, cwd=course)
        except subprocess.TimeoutExpired:
            print(f"  cells of {prefix}: time limit", file=sys.stderr)
            return [[{"type": "error", "text": "time limit"}] for _ in cells]
        finally:
            os.unlink(f.name)
        if res.returncode:
            print(f"  cells of {prefix} failed:\n{res.stderr[-2000:]}", file=sys.stderr)
            return [[{"type": "error", "text": "runner failed"}] for _ in cells]
        return json.loads(res.stdout)
    return run


# Course modules the app does not need in Python (lecture rendering, the desktop app).
# cbuild.py stays: the graders of M10 L1, L2 and L4 import it (only L3 builds C code).
PY_SKIP = {"lecture_anim.py", "audio_audit.py", "visual_audit.py", "tts_worker_qwen.py"}


def python_zip(course: Path, dest: Path) -> int:
    """course/python.zip: the adcs_academy package, graders, workspace stubs and the app's Python
    (tools/pyshim, tools/pyapp), unpacked by the app's Python engine. Returns the file count."""
    import zipfile
    n = 0
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        def add(path: Path, arc: str):
            nonlocal n
            z.write(path, arc)
            n += 1
        for sub in ("adcs_academy", "graders", "workspace"):
            for f in sorted((course / sub).rglob("*")):
                rel = f.relative_to(course)
                if not f.is_file() or "__pycache__" in rel.parts or f.suffix in (".pyc",):
                    continue
                if sub == "adcs_academy" and (rel.parts[1] == "app" or f.name in PY_SKIP):
                    continue
                if f.suffix not in (".py", ".c", ".h", ".json", ".txt", ".csv"):
                    continue
                add(f, rel.as_posix())
        for f in sorted(SHIM.glob("*.py")):
            add(f, f"pyshim/{f.name}")
        for f in sorted((TOOLS / "pyapp").glob("*.py")):
            add(f, f"pyapp/{f.name}")
    return n


def copy_katex(site: Path) -> None:
    """KaTeX's stylesheet and woff2 fonts (the HTML is rendered at build time)."""
    dist = KATEX / "node_modules" / "katex" / "dist"
    dest = site / "vendor" / "katex"
    (dest / "fonts").mkdir(parents=True, exist_ok=True)
    shutil.copy(dist / "katex.min.css", dest / "katex.min.css")
    for f in (dist / "fonts").glob("*.woff2"):
        shutil.copy(f, dest / "fonts" / f.name)
    shutil.copy(dist.parent / "LICENSE", dest / "LICENSE")


_NEEDS = re.compile(r"^\s*(?:import|from)\s+(control|sgp4|matplotlib)\b", re.M)


def grader_facts(course: Path, lesson, mod) -> dict:
    """Can the app run this grader (no C compiler), and which extra Python packages it needs."""
    grader = course / lesson.grader
    texts = [grader.read_text(encoding="utf-8")] if grader.exists() else []
    support = grader.parent / "_support.py"
    if support.exists():
        texts.append(support.read_text(encoding="utf-8"))
    stub = course / "adcs_academy" / "stubs" / Path(mod.extra.get("workspace", "x.py")).name
    if stub.exists():
        texts.append(stub.read_text(encoding="utf-8"))
    joined = "\n".join(texts)
    c_code = bool(re.search(r"\b(cbuild|ctypes)\b", texts[0] if texts else ""))
    return {"code_in_app": bool(texts) and not c_code,
            # cvxpy is large to load: only for the lesson whose own checks name it (M09 L3)
            "py_needs": sorted(set(_NEEDS.findall(joined)) | ({"cvxpy"} if "cvxpy" in "".join(texts[:1]) else set()))}


# ---------------------------------------------------------------- course

def build(course: Path, site: Path, cells: bool = True) -> dict:
    sys.path.insert(0, str(course))
    from adcs_academy import __version__, content  # noqa: E402

    out = site / "course"
    out.mkdir(parents=True, exist_ok=True)
    rev = subprocess.run(["git", "-C", str(course), "describe", "--tags", "--always"],
                         capture_output=True, text=True).stdout.strip()
    data = {"course_version": __version__, "course_rev": rev, "modules": []}
    try:   # where each concept is taught (DID-13); older courses have no map
        from adcs_academy.sections import concept_sections  # noqa: E402
        where = concept_sections()
    except ImportError:
        where = {}
    try:   # Check yourself key points (DID-09)
        from adcs_academy.selfcheck import questions as selfcheck_questions  # noqa: E402
    except ImportError:
        selfcheck_questions = None
    pages: list[tuple[Path, str]] = []
    math: list = []
    problems = []

    for mid, mod in content.MODULES.items():
        (out / mid).mkdir(exist_ok=True)
        lessons = []
        for n, lesson in enumerate(mod.lessons, 1):
            src = course / lesson.source
            runner = make_cell_runner(course, out / mid, f"L{n}", cells)
            page, info = lesson_page(lesson, src.read_text(encoding="utf-8"), runner, math, f"course/{mid}/")
            if info.pop("cell_errors"):
                problems.append(lesson.id)
            rel = f"course/{mid}/L{n}.html"
            pages.append((site / rel, page))
            lessons.append({
                "id": lesson.id, "n": n, "title": lesson.title, "minutes_read": lesson.minutes_read,
                "work": info["work"], "objectives": lesson.objectives, "concepts": lesson.concepts,
                "derivations": [d.id for d in mod.derivations.values() if d.lesson == lesson.id],
                "page": rel, "has_grader": bool(lesson.grader),
                **({"selfcheck": [{"q": q.text, "points": q.points} for q in selfcheck_questions(lesson.id)]}
                   if selfcheck_questions else {}),
                **grader_facts(course, lesson, mod),
            })
        project = None
        if mod.project and (course / mod.project).exists():
            ptext = protect_math((course / mod.project).read_text(encoding="utf-8"), math)
            ptitle = ptext.split("\n", 1)[0].lstrip("# ").strip()
            rel = f"course/{mid}/project.html"
            pages.append((site / rel, md_to_html(ptext.split("\n", 1)[1])))
            project = {"title": ptitle, "page": rel}
        workspace = None
        ws_rel = mod.extra.get("workspace", "")
        stub = course / "adcs_academy" / "stubs" / Path(ws_rel).name
        if ws_rel.endswith(".py") and stub.exists():
            (out / "stubs").mkdir(exist_ok=True)
            shutil.copy(stub, out / "stubs" / stub.name)
            workspace = {"file": ws_rel, "stub": f"course/stubs/{stub.name}"}
        data["modules"].append({
            "id": mid, "title": mod.title, "workspace": workspace, "summary": mod.summary, "weeks": mod.weeks,
            "hardware": mod.hardware, "lessons": lessons, "project": project,
            "concepts": {cid: {"title": c.title, **({"section": where[cid][1]} if cid in where else {})}
                         for cid, c in mod.concepts.items()},
            "derivations": {d.id: {"lesson": d.lesson, "prompt": d.prompt, "symbols": d.symbols,
                                   "mode": d.mode} for d in mod.derivations.values()},
        })
        print(f"{mid}: {len(lessons)} lessons")

    for name in ("sources", "disclaimer"):   # courses before 0.29.0 do not have these pages
        src = course / "docs" / f"{name}.md"
        if src.exists():
            title, page = about_page(src.read_text(encoding="utf-8"))
            pages.append((out / f"{name}.html", page))
            data.setdefault("about", {})[name] = {"title": title, "page": f"course/{name}.html"}

    copy_katex(site)
    rendered = render_math(math)
    for path, page in pages:
        page = re.sub(r"\ue000M(\d+)\ue001", lambda m: rendered[int(m.group(1))], page)
        path.write_text(page, encoding="utf-8")
    nfiles = python_zip(course, out / "python.zip")
    print(f"python.zip: {nfiles} files, {(out / 'python.zip').stat().st_size / 1e6:.1f} MB")
    (out / "course.json").write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"course {data['course_version']} ({rev}): {len(pages)} pages, {len(math)} formulas")
    if problems:
        print(f"note: some 'See it' cells failed in {', '.join(problems)}", file=sys.stderr)
    return data


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 2:
        print(__doc__)
        return 2
    build(Path(args[0]).resolve(), Path(args[1]).resolve(), cells="--no-cells" not in sys.argv)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
