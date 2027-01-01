"""Tests for the catalogue and render-planning tools (run: python3 -m unittest discover -s tests)."""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import build_catalog  # noqa: E402
import plan_renders  # noqa: E402


def fake_video(course: Path, lid: str, title: str, script="abc"):
    """A finished video in the course repository."""
    mod, les = lid.split(".")
    for path, data in ((f"videos/{mod}-{les}.mp4", b"\0" * 1000), (f"videos/{mod}-{les}.vtt", b"WEBVTT\n"),
                       (f"adcs_academy/app/static/posters/{mod}-{les}.jpg", b"jpg"),
                       (f"lectures/{mod}/{les}_x.script.md", f"# {lid} {title}\n## a | b\n".encode())):
        (course / path).parent.mkdir(parents=True, exist_ok=True)
        (course / path).write_bytes(data)
    with open(course / "adcs_academy" / "app" / "videos.txt", "a", encoding="utf-8") as f:
        f.write(f"# comment\n\n{lid} 600.0 1000 0123 {script}\n  chapter 0.0 Intro\n  chapter 60.0 Main: part 2\n"
                "  source 10.0 M&C §2.1\n  source 30.0 Vallado §3\n")


class CatalogTest(unittest.TestCase):
    def setUp(self):
        self.site, self.course = Path(tempfile.mkdtemp()), Path(tempfile.mkdtemp())
        shutil.copy(ROOT / "site" / "modules.json", self.site)

    def tearDown(self):
        shutil.rmtree(self.site)
        shutil.rmtree(self.course)

    def test_order_fields_and_files(self):
        for lid, title in (("m07.L10", "Ten"), ("m07.L2", "Two"), ("m09.L1", "Ascent"), ("h01.L3", "The first heartbeat")):
            fake_video(self.course, lid, title)
        cat = build_catalog.build(self.site, self.course)
        mods = {m["id"]: m for m in cat["modules"]}
        self.assertEqual(len(cat["modules"]), 12)                  # the introduction, ten modules and the hardware series
        self.assertEqual(cat["modules"][0]["id"], "m00")
        self.assertEqual([lec["id"] for lec in mods["h01"]["lectures"]], ["h01.L3"])
        self.assertEqual(sorted(n for v in mods["h01"]["labs"].values() for n in v), list(range(1, 10)))
        self.assertEqual([lec["id"] for lec in mods["m07"]["lectures"]], ["m07.L2", "m07.L10"])
        lec = mods["m09"]["lectures"][0]
        self.assertEqual((lec["title"], lec["n"], lec["size_bytes"], lec["duration"]), ("Ascent", 1, 1000, 600.0))
        self.assertEqual(lec["chapters"], [{"title": "Intro", "start": 0.0}, {"title": "Main: part 2", "start": 60.0}])
        self.assertEqual(lec["sources"], [{"time": 10.0, "cite": "M&C §2.1"}, {"time": 30.0, "cite": "Vallado §3"}])
        self.assertEqual((lec["video"], lec["subtitles"], lec["poster"]), ("m09/L1.mp4", "m09/L1.vtt", "m09/L1.jpg"))
        for key in ("video", "subtitles", "poster"):
            self.assertTrue((self.site / lec[key]).is_file())
        self.assertEqual(mods["m08"]["lectures"], [])

    def test_a_missing_video_stops_the_build(self):
        fake_video(self.course, "m09.L1", "Ascent")
        (self.course / "videos" / "m09-L1.mp4").unlink()
        with self.assertRaises(FileNotFoundError):
            build_catalog.build(self.site, self.course)


class NoRenderDataTest(unittest.TestCase):
    def test_render_never_uploads_the_json(self):
        """Owner, 2026-12-27: the .json files of the videos are never shared."""
        text = (ROOT / ".github" / "workflows" / "render.yml").read_text()
        self.assertIn("for ext in mp4 vtt jpg video.txt;", text)
        self.assertNotIn("jpg json", text)


class PlanTest(unittest.TestCase):
    def setUp(self):
        self.course = Path(tempfile.mkdtemp())
        for rel in ["lectures/m07/L1_linear.py", "lectures/m07/L2_pid.py", "lectures/m09/L1_ascent.py"]:
            p = self.course / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(f"# {rel}\n")
        (self.course / "lectures/m07/L1_linear.sources.md").write_text("not a script")
        self.done({})

    def tearDown(self):
        shutil.rmtree(self.course)

    def done(self, scripts):
        """The finished videos of the course, with the hash of the script that each was made from."""
        path = self.course / "adcs_academy" / "app" / "videos.txt"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(f"{lid} 600.0 1000 0123 {h}\n" for lid, h in scripts.items()))

    def plan(self, sel):
        out = subprocess.run([sys.executable, str(ROOT / "tools/plan_renders.py"), str(self.course), sel],
                             capture_output=True, text=True, check=True).stdout
        kv = dict(line.split("=", 1) for line in out.splitlines())
        return [x["id"] for x in json.loads(kv["matrix"])], kv["any"]

    def test_selections(self):
        self.assertEqual(self.plan("all"), (["m07.L1", "m07.L2", "m09.L1"], "true"))
        self.assertEqual(self.plan("m09"), (["m09.L1"], "true"))
        self.assertEqual(self.plan("m07.L2, m09.L1"), (["m07.L2", "m09.L1"], "true"))

    def test_hardware_series(self):
        p = self.course / "lectures/h01/L3_first_heartbeat.py"
        p.parent.mkdir(parents=True)
        p.write_text("# hardware\n")
        self.assertEqual(self.plan("h01"), (["h01.L3"], "true"))
        self.assertIn("h01.L3", self.plan("all")[0])

    def test_new_or_changed(self):
        blob = {k: plan_renders.blob(self.course, v) for k, v in (
            ("m07.L1", "lectures/m07/L1_linear.py"), ("m07.L2", "lectures/m07/L2_pid.py"),
            ("m09.L1", "lectures/m09/L1_ascent.py"))}
        self.done({"m07.L1": blob["m07.L1"], "m07.L2": "old"})
        self.assertEqual(self.plan("new-or-changed"), (["m07.L2", "m09.L1"], "true"))
        self.done(blob)
        self.assertEqual(self.plan(""), ([], "false"))


if __name__ == "__main__":
    unittest.main()


class CourseBundleTest(unittest.TestCase):
    """tools/build_course.py: maths protection, sections and placeholders (no course repo needed)."""

    @classmethod
    def setUpClass(cls):
        try:
            import build_course
        except ImportError as e:      # markdown missing
            raise unittest.SkipTest(str(e))
        cls.bc = build_course

    def test_math_outside_code_only(self):
        store = []
        md = "Inline $a_1 < b$ and\n$$ A = \\begin{bmatrix}1\\end{bmatrix} $$\n`$not$` costs $5 and $10\n```python\nx = '$y$'\n```\nspans $x +\ny$ lines"
        out = self.bc.protect_math(md, store)
        self.assertEqual([s["tex"] for s in store], ["a_1 < b", "A = \\begin{bmatrix}1\\end{bmatrix}", "x +\ny"])
        self.assertEqual([s["display"] for s in store], [False, True, False])
        self.assertIn("`$not$`", out)
        self.assertIn("costs $5 and $10", out)
        self.assertIn("x = '$y$'", out)

    def test_math_not_across_paragraphs(self):
        store = []
        self.bc.protect_math("a $x\n\ny$ b", store)
        self.assertEqual(store, [])

    def test_about_page_keeps_only_links_inside_the_app(self):
        title, page = self.bc.about_page(
            "# Sources\n\nSee the [disclaimer](disclaimer.md) and the [policy](sources-policy.md).\n\n"
            "**On this page:** [main books](#main-books) \u00b7\n[more](#more)\n\n## Main books\n\n"
            "- A. Author: \"Title\", 2024, [arXiv:2402.04830](https://arxiv.org/abs/2402.04830)\n\n"
            "Please\n[open an issue](https://github.com/0h3xn4/adcs-academy/issues/new/choose).\n")
        self.assertEqual(title, "Sources")
        self.assertIn('<a href="#about/disclaimer">disclaimer</a>', page)
        self.assertEqual(page.count("<a "), 1)
        self.assertIn('"Title", 2024, arXiv:2402.04830', page.replace("&quot;", '"'))
        self.assertIn("open an issue (github.com/0h3xn4/adcs-academy/issues/new/choose)", page)
        self.assertNotIn("On this page", page)

    def test_section_kinds(self):
        k = self.bc.section_kind
        self.assertEqual(k("See it — with your own code"), "see-own")
        self.assertEqual(k("See it"), "see")
        self.assertEqual(k("Derive it (paper first)"), "derive")
        self.assertEqual(k("Check yourself (answer aloud, no notes)"), "check")
        self.assertEqual(k("Something else"), "other")

    def test_lesson_page_hooks_and_cells(self):
        class L:
            id = "m01.L3"
        md = "\n".join([
            "# M01 · L3 — Quaternions", "", "**Read:** ~10 min · **Work:** 90–120 min · **Grader:** `x`", "",
            "**After this lesson you can:**", "", "1. Build $q$.", "", "---", "",
            "## Read", "", "Text with $A(q)$.", "",
            "```python", "from adcs_academy import try_it", 'try_it("m01.quat-def", "m01.quat-product")   # quick check', "```", "",
            "## See it", "", "```python", "%matplotlib inline", "from adcs_academy.viz import double_cover", "double_cover()", "```", "",
            "## See it — with your own code", "", "```python", "from workspace import m01_attitude as att", "```", "",
            "## Do it", "", "```python", "from adcs_academy import check", 'check("m01.L3")', "```", "",
            "## Derive it (paper first)", "", "**D4.** Expand.", "", "```python", "from adcs_academy import derive",
            'derive("m01.D4", "...")', "```", "", "```python", 'derive("m01.D5", "...")', "```", "",
            "## Drill it", "", "`adcs-academy drill m01.L3` in a terminal.", "",
        ])
        ran = []

        def run(cells):
            ran.append(cells)
            return [[{"type": "text", "text": "hello"}, {"type": "image", "file": "L3-1.png", "width": 480, "height": 300}]]
        math = []
        page, info = self.bc.lesson_page(L, md, run, math, "course/m01/")
        self.assertEqual(info["work"], "90–120 min")
        self.assertEqual(ran, [["from adcs_academy.viz import double_cover\ndouble_cover()"]])
        # the size is reserved before the lazy figure loads, so the page does not jump
        self.assertIn('<img src="course/m01/L3-1.png" alt="Figure" width="480" height="300" loading="lazy">', page)
        self.assertIn("This cell runs your own code", page)
        for kind in ("check", "derive", "drill"):
            self.assertEqual(page.count(f'data-hook="{kind}"'), 1, kind)
        self.assertIn('data-hook="try" data-lesson="m01.L3" data-concepts="m01.quat-def,m01.quat-product"', page)
        self.assertNotIn("try_it", page)
        self.assertNotIn("adcs-academy drill", page)
        self.assertNotIn("%matplotlib", page)
        self.assertNotIn("<h1", page)
        self.assertNotIn("**Read:**", page)
        self.assertEqual([m["tex"] for m in math], ["q", "A(q)"])
        self.assertEqual(info["cells"], 2)

    def test_a_list_in_a_list_stays_a_list(self):
        """A nested list with 3 spaces ran together in one paragraph (m04.L1, m07.L2, three projects)."""
        page = self.bc.md_to_html("1. First:\n   - a\n   - b\n2. Second\n\n| x | y |\n|---|---|\n| 1 | 2 |")
        self.assertEqual(page.count("<ol>"), 1)
        self.assertEqual(page.count("<ul>"), 1)
        self.assertEqual(page.count("<li>"), 4)
        self.assertIn("<table>", page)

    def test_recall_says_its_text_once(self):
        """The recall card says what the paragraph above its cell says."""
        import importlib.util
        if not importlib.util.find_spec("adcs_academy"):
            self.skipTest("needs the course; the apk workflow runs it")
        class L:
            id = "m02.L1"
        md = ("# M02 \u00b7 L1 \u2014 T\n\n## Read\n\n**Recall first.** Two questions\nfrom before.\n\n"
              "```python\nfrom adcs_academy import recall\nrecall(\"m02.L1\")\n```\n\nText.\n")
        page, _ = self.bc.lesson_page(L, md, lambda cells: [], [])
        self.assertEqual(page.count('data-hook="recall"'), 1)
        self.assertNotIn("Recall first", page)
        self.assertIn("Text.", page)


class CompileWheelsTest(unittest.TestCase):
    """tools/compile_wheels.py: Python starts faster with compiled packages."""

    def test_wheels_and_lock_file(self):
        import hashlib
        import io
        import json
        import marshal
        import subprocess
        import zipfile
        here = ".".join(map(str, sys.version_info[:2]))
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "extra").mkdir()
            for f in (d / "a-1-py3-none-any.whl", d / "extra" / "b-1-py3-none-any.whl"):
                with zipfile.ZipFile(f, "w") as z:
                    z.writestr("a/__init__.py", "X = 41 + 1\n")
                    z.writestr("a/tests/test_x.py", "assert False\n")
                    z.writestr("a/other.py", "print 1\n")
                    z.writestr("a/data.txt", "data")
                    z.writestr("a-1.dist-info/METADATA", "Name: a")
            lock = {"info": {"python": here + ".2"},
                    "packages": {"a": {"file_name": "a-1-py3-none-any.whl", "sha256": "old"},
                                 "c": {"file_name": "c-1.whl", "sha256": "same"}}}
            (d / "pyodide-lock.json").write_text(json.dumps(lock))
            tool = [sys.executable, str(ROOT / "tools" / "compile_wheels.py"), tmp]
            subprocess.run(tool, check=True, capture_output=True)
            got = json.loads((d / "pyodide-lock.json").read_text())["packages"]
            data = (d / "a-1-py3-none-any.whl").read_bytes()
            self.assertEqual(got["a"]["sha256"], hashlib.sha256(data).hexdigest())
            self.assertEqual(got["c"]["sha256"], "same")
            for f in (io.BytesIO(data), d / "extra" / "b-1-py3-none-any.whl"):
                with zipfile.ZipFile(f) as z:
                    self.assertEqual(sorted(z.namelist()), ["a-1.dist-info/METADATA", "a/__init__.pyc", "a/data.txt", "a/other.py"])
                    ns = {}
                    exec(marshal.loads(z.read("a/__init__.pyc")[16:]), ns)
                    self.assertEqual(ns["X"], 42)
            # compiled for another Python version, they would not load: stop the build
            lock["info"]["python"] = "3.1.0"
            (d / "pyodide-lock.json").write_text(json.dumps(lock))
            self.assertNotEqual(subprocess.run(tool, capture_output=True).returncode, 0)


class PngSizeTest(unittest.TestCase):
    """run_cells.png_size reads a figure's size for the <img> width and height."""

    def test_size_of_a_saved_figure(self):
        try:
            import run_cells
        except ImportError as e:      # matplotlib missing
            raise unittest.SkipTest(str(e))
        import matplotlib.pyplot as plt
        fig = plt.figure(figsize=(3, 2))
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "f.png"
            fig.savefig(f, dpi=100)
            plt.close(fig)
            self.assertEqual(run_cells.png_size(f), (300, 200))


class WorkedExampleTest(unittest.TestCase):
    """Worked examples (DID-06): the page hook and the bridge (needs the course with
    adcs_academy.worked installed; skipped otherwise)."""

    @classmethod
    def setUpClass(cls):
        try:
            import adcs_academy.worked  # noqa: F401
        except ImportError as e:
            raise unittest.SkipTest(f"course with adcs_academy.worked not installed: {e}")
        sys.path.insert(0, str(ROOT / "tools" / "pyapp"))
        import academy_app
        cls.app = academy_app
        try:
            import build_course
        except ImportError as e:      # markdown missing
            raise unittest.SkipTest(str(e))
        cls.bc = build_course

    def test_hook_holds_the_full_example(self):
        html = self.bc.worked_hook("m01.L3")
        self.assertIn('data-hook="worked" data-lesson="m01.L3"', html)
        self.assertIn('<h4 class="wx-title">Quaternion from axis and angle</h4>', html)
        self.assertNotIn("<pre", html)                    # laid out, not code text
        for part in ("<dt>Given</dt>", "<dt>Find</dt>", 'class="wx-steps"', 'class="wx-answer"',
                     'class="wx-source"'):
            self.assertIn(part, html)
        self.assertEqual(html.count('<li class="wx-step"'), 4)
        self.assertIn("φ", html)                         # phi typeset

    def test_matrix_and_notation_are_typeset(self):
        import worked_view
        self.assertEqual(worked_view.fmt("A_CN(2,1) = -0.0981"), "A<sub>CN</sub>(2,1) = \u22120.0981")
        self.assertEqual(worked_view.fmt("h^p, 2.0e-06, q4 & x<y"),
                         "h<sup>p</sup>, 2.0e-06, q<sub>4</sub> &amp; x&lt;y")
        html = self.bc.worked_hook("m01.L1")
        self.assertIn('<table class="wx-matrix" aria-label="A_CB: 3 by 3 matrix">', html)
        self.assertEqual(html.count("<tr>"), 3)

    def test_round_hides_values_and_checks_steps(self):
        r = self.app.worked_round("m01.L3", 2, 5)
        asked = [s for s in r["steps"] if "ask" in s]
        self.assertEqual([s["n"] for s in asked], [3, 4])
        self.assertNotIn("value", str(r["steps"]))
        self.assertNotIn("result", str(asked))
        self.assertEqual(r["html"].count('class="wx-step wx-ask"'), 2)
        self.assertNotIn("wx-answer", r["html"])          # the answer stays hidden
        shown = self.app.worked_check(r["token"], 3, None)
        self.assertIsNone(shown["ok"])
        self.assertIn('class="wx-result"', shown["html"])
        self.assertIn("error", self.app.worked_check(r["token"], 4, "1, 2"))
        self.assertFalse(self.app.worked_check(r["token"], 4, "0, 0, 0, 1")["ok"])
        self.assertIn("error", self.app.worked_check("nope", 4, "1"))


class ExamBridgeTest(unittest.TestCase):
    """tools/pyapp/academy_app.py exam_*: the app's bridge to adcs_academy.exam (needs the course
    installed, e.g. `pip install -e <course>`; skipped otherwise)."""

    @classmethod
    def setUpClass(cls):
        try:
            import adcs_academy.exam  # noqa: F401
        except ImportError as e:
            raise unittest.SkipTest(f"course with adcs_academy.exam not installed: {e}")
        sys.path.insert(0, str(ROOT / "tools" / "pyapp"))
        import academy_app
        cls.app = academy_app

    def test_questions_hold_no_answers_and_scoring_matches_the_course(self):
        from adcs_academy import exam
        app = self.app
        started = app.exam_start("m01", json.dumps({"concepts": {}}), 7)
        self.assertEqual(len(started["questions"]), 10)
        self.assertEqual(started["counts"], {"drill": exam.DRILLS, "derive": exam.DERIVATIONS,
                                             "check": exam.CHECKS})
        text = json.dumps(started)
        self.assertNotIn("_secret", text)
        mirror = exam.build("m01", st={"concepts": {}}, seed=7)   # same seed, same exam
        self.assertEqual([q.public() for q in mirror], started["questions"])
        for q in mirror:
            if q.kind == "derive":
                from adcs_academy import content
                self.assertNotIn(content.derivation(q.id).target, text)
        tok = started["token"]
        self.assertIn("error", app.exam_answer(tok, 1, ""))            # unreadable: asked again
        self.assertIn("error", app.exam_finish(tok))                   # not all answered
        for i, q in enumerate(mirror):
            if q.kind == "check":
                good = "".join("T" if t else "F" for t in q._secret)
            elif q.kind == "derive":
                from adcs_academy import content
                good = content.derivation(q.id).target
            else:
                import numpy as np
                good = ", ".join(repr(float(x)) for x in np.atleast_1d(q._secret.answer))
            self.assertEqual(app.exam_answer(tok, q.n, good if i < 7 else "?"), {"noted": True})
        res = app.exam_finish(tok)
        self.assertEqual(res["score"], 7.0)
        self.assertTrue(res["passed"])
        self.assertEqual(res["kind"], "exam")
        self.assertEqual(len(res["rows"]), 10)
        self.assertIn("error", app.exam_finish(tok))                   # used up

    def test_selftest_runs_every_module_exam(self):
        out = self.app.selftest()
        self.assertEqual(out["failures"], [])
        self.assertGreaterEqual(out["exams"], 10)


class FetchRetryTest(unittest.TestCase):
    """tools/fetch_pyodide.py: a dropped CDN connection is tried again, not a failed build."""

    def test_retries_then_succeeds_and_leaves_no_part_file(self):
        import urllib.error
        from unittest import mock
        import fetch_pyodide
        calls = []

        def flaky(url, dest):
            calls.append(url)
            if len(calls) < 3:
                Path(dest).write_bytes(b"half")
                raise urllib.error.URLError("[SSL: UNEXPECTED_EOF_WHILE_READING]")
            Path(dest).write_bytes(b"whole")

        with tempfile.TemporaryDirectory() as d, mock.patch("urllib.request.urlretrieve", flaky), mock.patch("time.sleep"):
            dest = Path(d) / "pkg.whl"
            fetch_pyodide.fetch("https://cdn.example/pkg.whl", dest)
            self.assertEqual(len(calls), 3)
            self.assertEqual(dest.read_bytes(), b"whole")
            self.assertFalse((Path(d) / "pkg.whl.part").exists())

    def test_gives_up_after_the_last_try(self):
        import urllib.error
        from unittest import mock
        import fetch_pyodide

        def down(url, dest):
            raise urllib.error.URLError("reset")

        with tempfile.TemporaryDirectory() as d, mock.patch("urllib.request.urlretrieve", down), mock.patch("time.sleep"):
            with self.assertRaises(urllib.error.URLError):
                fetch_pyodide.fetch("https://cdn.example/x", Path(d) / "x", tries=3)
            self.assertEqual(list(Path(d).iterdir()), [])
