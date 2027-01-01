"""The app's Python bridge (tools/pyapp/academy_app.py) with the course installed.

Run: python3 -m unittest discover -s tests. Skipped without the course (adcs_academy) and
matplotlib, as in the check workflow; the apk workflow's smoke test runs the app itself.
"""
import base64
import io
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

try:
    import matplotlib
    import adcs_academy.viz  # noqa: F401
    from PIL import Image
    HAVE_COURSE = hasattr(adcs_academy.viz, "_render_png")
except ImportError:
    HAVE_COURSE = False


@unittest.skipUnless(HAVE_COURSE, "needs the course (0.30.0 or later) and matplotlib")
class LiveExplorerTest(unittest.TestCase):
    """Moving a slider must not move what is below the figure (Burki, 2026-12-18): the
    pictures of one explorer keep one size, and its text keeps its number of lines."""

    @classmethod
    def setUpClass(cls):
        matplotlib.use("Agg")
        sys.path[:0] = [str(ROOT / "tools" / "pyshim"), str(ROOT / "tools" / "pyapp")]
        sys.modules.pop("ipywidgets", None)       # the app's stand-in, as in Pyodide
        import academy_app
        cls.app = academy_app

    @classmethod
    def tearDownClass(cls):
        for p in ("pyshim", "pyapp"):
            sys.path.remove(str(ROOT / "tools" / p))
        sys.modules.pop("ipywidgets", None)

    def sizes_and_lines(self, outputs):
        sizes = [Image.open(io.BytesIO(base64.b64decode(o["png"]))).size for o in outputs if o["type"] == "image"]
        lines = [o["text"].count("\n") for o in outputs if o["type"] == "text"]
        return sizes, lines

    def check(self, code, name, values):
        r = self.app.run_cell(code)
        self.assertTrue(r["token"])
        sizes, lines = self.sizes_and_lines(r["outputs"])
        self.assertEqual(len(sizes), 1)
        for v in values:
            now_sizes, now_lines = self.sizes_and_lines(self.app.update_explorer(r["token"], {name: v})["outputs"])
            self.assertEqual(now_sizes, sizes, f"{name}={v}: the picture changed size")
            self.assertEqual(len(now_lines), len(lines))
            self.assertTrue(all(a >= b for a, b in zip(now_lines, lines)), f"{name}={v}: the text got shorter")
            lines = now_lines

    def test_cw_explorer_keeps_its_picture_size(self):
        """Its tick labels change width with the start position (before: 4 sizes per drag)."""
        self.check("from adcs_academy.viz_m08 import cw_explorer\ncw_explorer()", "x0", [-1000, 1000, 350, -650])

    def test_axis_angle_explorer_keeps_its_text_lines(self):
        self.check("from adcs_academy.viz import axis_angle_explorer\naxis_angle_explorer()", "angle", [0, 180, 355, 60])

    def test_a_later_cell_uses_the_imports_of_the_first(self):
        """Second "See it" cells failed with NameError (m01.L2, m02.L2, m07.L2)."""
        first = "from math import sqrt\nprint('not again')"
        self.assertIn("NameError", self.app.run_cell("print(sqrt(4))")["outputs"][0]["text"])
        out = self.app.run_cell("print(sqrt(4))", [first])["outputs"]
        self.assertEqual("".join(o["text"] for o in out).strip(), "2.0")

    def test_the_cells_that_failed_run(self):
        import re
        import matplotlib.pyplot as plt
        lessons = Path(adcs_academy.__file__).resolve().parents[1] / "lessons"
        if not lessons.is_dir():
            self.skipTest("no lesson files next to the package")
        ran = 0
        for f in [next((lessons / m).glob("L2*.md")) for m in ("m01", "m02", "m07")]:
            text = re.split(r"^## See it\b[^\n]*$", f.read_text(encoding="utf-8"), flags=re.M)[1]
            text = re.split(r"^## ", text, flags=re.M)[0]
            cells = [c.replace("%matplotlib inline\n", "") for c in re.findall(r"```python\n(.*?)```", text, re.S)]
            for i, code in enumerate(cells):
                errors = [o["text"] for o in self.app.run_cell(code, cells[:i])["outputs"] if o["type"] == "error"]
                self.assertEqual(errors, [], f"{f.name}, cell {i + 1}")
                plt.close("all")
                ran += 1
        self.assertGreaterEqual(ran, 6)

    def test_an_explorer_of_a_stopped_python_says_expired(self):
        """After Stop the page kept old tokens: the sliders and the drill then stayed dead."""
        self.assertEqual(self.app.update_explorer("x1-old", {}), {"outputs": [], "expired": True})
        self.assertTrue(self.app.check_answer("old", "1").get("expired"))
        self.assertTrue(self.app.skip_problem("old").get("expired"))


if __name__ == "__main__":
    unittest.main()
