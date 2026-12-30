"""Tests for tools/youtube.py: the limits that YouTube sets, and our own rules (needs neither ffmpeg nor Pillow)."""
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import youtube  # noqa: E402

META = {"id": "m01.L1", "title": "Frames", "duration": 600.0,
        "chapters": [{"title": "Opening", "start": 0.4}, {"title": "1 · One", "start": 60.9}, {"title": "Recap", "start": 500.0}],
        "sources": [{"cite": "M&C §2.1"}, {"cite": "Vallado §3"}, {"cite": "§2.2, p. 3; m01.L1; labs, Module 3"}]}


class TextTest(unittest.TestCase):
    def test_every_lecture_has_texts(self):
        texts = youtube.catalogue()
        self.assertEqual(52, len(texts))
        for lid, t in texts.items():
            with self.subTest(lid):
                second, x0, y0, x1, y1 = t["thumb"]
                self.assertGreater(second, 10)
                self.assertTrue(0 <= x0 < x1 <= 1920 and 0 <= y0 < y1 <= 1080)
                self.assertTrue(t["big"] and t["about"])
                self.assertRegex(t["lead"], r"^[A-Z6].{20,115}[^.,]$")

    def test_every_description_fits(self):
        texts = youtube.catalogue()
        long_meta = {**META, "chapters": [{"title": f"{i} · {'x' * 50}", "start": i * 60} for i in range(14)]}
        for lid, t in texts.items():
            out = youtube.description(lid, long_meta, t, "y" * 100)
            self.assertLessEqual(len(out), 5000)
            self.assertIn("AI voice", out)
            for head in ("Chapters", "About ADCS Academy", "Sources", "Disclaimer", "How this video was made", "Licence"):
                self.assertEqual(1, out.count(f"\n\n{head}\n"))
            self.assertNotIn("Impressum", out)
            self.assertRegex(out, "for engineers.* graduate students|for engineers.* postgraduate students")
            self.assertNotIn("?", out.split("\n\nChapters")[0])        # the audience is professional: topics, no teaser questions
            self.assertIn("CC BY-NC-ND 4.0", out)
            self.assertIn("without any warranty", out)
            self.assertIn("not checked, approved or endorsed", out)
            self.assertEqual(lid[0] == "h", "This is not legal advice" in out)

    def test_all_cited_sources_are_named_and_no_others(self):
        out = youtube.description("m01.L1", META, youtube.catalogue()["m01.L1"], None)
        self.assertEqual(4, len(youtube.sources(META)))
        self.assertIn("Markley", out)
        self.assertIn("Vallado", out)
        self.assertNotIn("Best Practices", out)
        self.assertIn("\n- [M&C] F. L. Markley", out)              # the short name that the video shows, then the full source
        self.assertIn("\n- [Vallado] D. A. Vallado", out)
        self.assertIn("\n- [labs] Lab instructions", out)
        self.assertIn("belongs to the source before it", out)
        self.assertNotIn("Next in the playlist", out)

    def test_the_last_lecture_and_the_last_drone_part_say_so(self):
        for lid in ("m10.L4", "h01.L9"):
            self.assertIn("This is the last", youtube.description(lid, META, youtube.catalogue()[lid], None))

    def test_the_longest_key_wins(self):
        cites = [{"cite": "Chen et al. 2018, p. 2; Chen et al., p. 1"}, {"cite": "§ 43 (2) LuftVG"}]
        self.assertEqual(["Z. Chen", "S. Chen", "Luftver"], [x.split("] ")[1][:7] for x in youtube.sources({"id": "x", "sources": cites})])

    def test_two_short_names_of_one_source_share_a_line(self):
        cites = [{"cite": "SciPy documentation, a"}, {"cite": "SciPy 1.18 documentation, b"}, {"cite": "m03.L1; m03.L2"}, {"cite": "SciPy documentation, c"}]
        got = youtube.sources({"id": "m06.L3", "sources": cites})
        self.assertEqual(["[SciPy documentation] or [SciPy 1.18 documentation] SciPy", "[m03.L1] or [m03.L2] Lecture of this course (m"],
                         [x.split(":")[0] for x in got])

    def test_the_introduction_comes_first_and_is_no_lecture(self):
        texts = youtube.catalogue()
        self.assertEqual(["m00.L1", "m01.L1"], list(texts)[:2])
        out = youtube.description("m00.L1", META, texts["m00.L1"], "Frames")
        self.assertIn("This is the introduction to the course", out)
        self.assertIn("Next in the playlist: Frames", out)
        self.assertNotRegex(out, "Module 0|lecture 1 of|lessons/m00|starts with lecture")
        self.assertEqual("Introduction to ADCS Academy | Spacecraft ADCS & GNC Course",
                         youtube.video_title("m00.L1", "Introduction to ADCS Academy"))

    def test_an_unknown_source_stops_the_build(self):
        with self.assertRaises(SystemExit):
            youtube.sources({"id": "x", "sources": [{"cite": "Nobody 1999, p. 3"}]})

    def test_angle_brackets_are_refused(self):
        with self.assertRaises(SystemExit):
            youtube.description("m01.L1", META, {"lead": "x", "about": "a < b"}, None)

    def test_titles(self):
        self.assertEqual("Quaternions | Spacecraft ADCS & GNC Course 1.3", youtube.video_title("m01.L3", "Quaternions"))
        self.assertEqual("Safety first | ADCS Academy Drone Series, Part 2", youtube.video_title("h01.L2", "Safety first"))


class ChapterTest(unittest.TestCase):
    def test_first_chapter_starts_at_zero(self):
        self.assertEqual(["0:00 Introduction", "1:00 One", "8:20 Recap"], youtube.chapters(META))

    def test_youtube_needs_three_chapters_of_ten_seconds(self):
        for starts in ([0, 60], [0, 60, 65]):
            with self.assertRaises(SystemExit):
                youtube.chapters({"id": "x", "chapters": [{"title": "a", "start": s} for s in starts]})

    def test_hours(self):
        self.assertEqual("1:01:05", youtube.stamp(3665.9))


class SubtitleTest(unittest.TestCase):
    def test_overlapping_cues_are_cut(self):
        got = youtube.clean_vtt("WEBVTT\n\n00:00:01.000 --> 00:00:03.050\none\n\n00:00:03.000 --> 00:00:04.000\ntwo\nlines\n")
        self.assertEqual("WEBVTT\n\n00:00:01.000 --> 00:00:03.000\none\n\n00:00:03.000 --> 00:00:04.000\ntwo\nlines\n", got)


class TextsTest(unittest.TestCase):
    def test_texts_of_a_course(self):
        with tempfile.TemporaryDirectory() as d:
            course, table = Path(d), ""
            (course / "lectures" / "m10").mkdir(parents=True)
            (course / "adcs_academy" / "app").mkdir(parents=True)
            for lid, title in (("m10.L3", "Code"), ("m10.L4", "Tests")):
                (course / "lectures" / "m10" / f"{lid[4:]}.script.md").write_text(f"# {lid} {title}\n")
                table += f"\n{lid} 600.0 1 blob script\n  chapter 0.0 A\n  chapter 60.9 B\n  chapter 500.0 C\n  source 5.0 M&C §2.1\n"
            videos = course / "adcs_academy" / "app" / "videos.txt"
            videos.write_text("# The videos\n" + table)
            got = youtube.texts(course)
            self.assertEqual(["Tests", None], [got[k]["next"] for k in ("m10.L3", "m10.L4")])
            self.assertIn("Next in the playlist: Tests | Spacecraft ADCS & GNC Course 10.4", got["m10.L3"]["description"])
            self.assertEqual(620.0, got["m10.L4"]["duration"])
            self.assertIn("0:00 Introduction\n1:00 B\n8:20 C\n", got["m10.L4"]["description"])
            self.assertIn("Markley", got["m10.L4"]["description"])
            videos.write_text(table.split("\nm10.L4")[0])
            with self.assertRaises(SystemExit):
                youtube.texts(course)


class PlanTest(unittest.TestCase):
    def test_groups(self):
        self.assertEqual(["m01.L1 m01.L2 m01.L3", "m01.L4 h01.L2"], youtube.plan("m01 h01.L2 m01.L1"))
        self.assertEqual(52, sum(len(g.split()) for g in youtube.plan("all")))
        with self.assertRaises(SystemExit):
            youtube.plan("m99")


if __name__ == "__main__":
    unittest.main()
