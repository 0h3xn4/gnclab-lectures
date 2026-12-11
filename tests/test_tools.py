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


def fake_render(site: Path, lid: str, title: str, video=True):
    mod, les = lid.split(".")
    d = site / mod
    d.mkdir(parents=True, exist_ok=True)
    if video:
        (d / f"{les}.mp4").write_bytes(b"\0" * 1000)
    meta = {"id": lid, "title": title, "duration": 600.0,
            "chapters": [{"title": "Intro", "start": 0.0}, {"title": "Main", "start": 60.0}],
            "citations": [{"time": 10.0, "cite": "M&C §2.1", "text": "secret narration"},
                          {"time": 20.0, "cite": "M&C §2.1", "text": "more"},
                          {"time": 30.0, "cite": "Vallado §3", "text": "x"}],
            "narration": [{"text": "secret narration"}], "take_warnings": [], "visual_findings": [],
            "video": f"{mod}/{les}.mp4", "subtitles": f"{mod}/{les}.vtt", "poster": f"{mod}/{les}.jpg",
            "size_bytes": 1}
    (d / f"{les}.json").write_text(json.dumps(meta))


class CatalogTest(unittest.TestCase):
    def setUp(self):
        self.site = Path(tempfile.mkdtemp())
        shutil.copy(ROOT / "site" / "modules.json", self.site)

    def tearDown(self):
        shutil.rmtree(self.site)

    def test_order_fields_and_no_narration(self):
        fake_render(self.site, "m07.L10", "Ten")
        fake_render(self.site, "m07.L2", "Two")
        fake_render(self.site, "m09.L1", "Ascent")
        fake_render(self.site, "m09.L2", "No video", video=False)
        cat = build_catalog.build(self.site)
        mods = {m["id"]: m for m in cat["modules"]}
        self.assertEqual(len(cat["modules"]), 10)
        self.assertEqual([lec["id"] for lec in mods["m07"]["lectures"]], ["m07.L2", "m07.L10"])
        self.assertEqual([lec["id"] for lec in mods["m09"]["lectures"]], ["m09.L1"])
        lec = mods["m09"]["lectures"][0]
        self.assertEqual(lec["size_bytes"], 1000)
        self.assertEqual(lec["sources"], [{"time": 10.0, "cite": "M&C §2.1"}, {"time": 30.0, "cite": "Vallado §3"}])
        self.assertNotIn("secret narration", json.dumps(cat))
        self.assertEqual(mods["m08"]["lectures"], [])


class PlanTest(unittest.TestCase):
    def setUp(self):
        self.course = Path(tempfile.mkdtemp())
        self.pub = Path(tempfile.mkdtemp())
        for rel in ["lectures/m07/L1_linear.py", "lectures/m07/L2_pid.py", "lectures/m09/L1_ascent.py"]:
            p = self.course / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(f"# {rel}\n")
        (self.course / "lectures/m07/L1_linear.sources.md").write_text("not a script")

    def tearDown(self):
        shutil.rmtree(self.course)
        shutil.rmtree(self.pub)

    def plan(self, sel):
        out = subprocess.run([sys.executable, str(ROOT / "tools/plan_renders.py"), str(self.course), sel, str(self.pub)],
                             capture_output=True, text=True, check=True).stdout
        kv = dict(line.split("=", 1) for line in out.splitlines())
        return [x["id"] for x in json.loads(kv["matrix"])], kv["any"]

    def test_selections(self):
        self.assertEqual(self.plan("all"), (["m07.L1", "m07.L2", "m09.L1"], "true"))
        self.assertEqual(self.plan("m09"), (["m09.L1"], "true"))
        self.assertEqual(self.plan("m07.L2, m09.L1"), (["m07.L2", "m09.L1"], "true"))

    def test_new_or_changed(self):
        blob = plan_renders.blob(self.course, "lectures/m07/L1_linear.py")
        (self.pub / "m07-L1.json").write_text(json.dumps({"source_blob": blob}))
        (self.pub / "m07-L2.json").write_text(json.dumps({"source_blob": "old"}))
        self.assertEqual(self.plan("new-or-changed"), (["m07.L2", "m09.L1"], "true"))
        (self.pub / "m07-L2.json").write_text(json.dumps({"source_blob": plan_renders.blob(self.course, "lectures/m07/L2_pid.py")}))
        (self.pub / "m09-L1.json").write_text(json.dumps({"source_blob": plan_renders.blob(self.course, "lectures/m09/L1_ascent.py")}))
        self.assertEqual(self.plan(""), ([], "false"))


if __name__ == "__main__":
    unittest.main()
