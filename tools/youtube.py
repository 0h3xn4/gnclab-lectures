#!/usr/bin/env python3
"""YouTube versions of the lectures: video, thumbnail, subtitles, title and description.

Usage: python3 tools/youtube.py build <course repo> <out dir> [ids ...]   # e.g. m01.L1 (default: all)
       python3 tools/youtube.py texts <course repo> <out file>            # titles and descriptions of all lectures
       python3 tools/youtube.py brand <out dir>                           # channel picture and banner
       python3 tools/youtube.py plan "all"                                # job matrix for the workflow

<course repo> is a checkout of the course. "build" reads videos/mNN-LN.mp4 and .vtt there; both read the
titles from the lecture scripts, and length, chapters and sources from adcs_academy/app/videos.txt. Needs
ffmpeg, Pillow and the font Inter (package fonts-inter). The workflow youtube.yml runs it and fills the
release "youtube" with the videos, thumbnails and subtitles. The titles and descriptions are not in the
release: make them with "texts" where they are needed.

What changes compared with the lecture in the app:
- the sound is louder: YouTube turns loud videos down, but never turns quiet ones up;
- the first seconds say that the narrator is an AI voice (EU AI Act, Art. 50, asks for the
  disclosure at the first exposure at the latest);
- 20 seconds are added at the end: the address of the course, the disclaimer, and room for YouTube's
  end screen.
The lecture starts at 0:00, so chapter and subtitle times stay the same.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import build_catalog

ROOT = Path(__file__).resolve().parents[1]
COURSE = "https://github.com/0h3xn4/adcs-academy"
CHANNEL = "ADCS Academy"
AI_NOTE = "Narrator: AI voice, modelled on the author's own voice"
AI_SECONDS, END_SECONDS = 10, 20
LOUDNESS, PEAK_DB = -16.0, -1.5                    # LUFS and dBTP
FONTS = Path("/usr/share/fonts/opentype/inter")
NAVY, WHITE, GREY, YELLOW, BLUE = "#0A192D", "#FFFFFF", "#AEB8C6", "#F9D56E", "#7FD1FF"

GOALS = {                                                      # "In this module you learn to ..."
    "m01": "describe which way a spacecraft points", "m02": "predict how a spacecraft spins and tumbles",
    "m03": "compute where a satellite is on its orbit", "m04": "add the shape of the Earth and air drag to an orbit",
    "m05": "get a good estimate from noisy measurements", "m06": "find the attitude of a spacecraft from sensor data",
    "m07": "make a vehicle turn and hold its attitude", "m08": "plan manoeuvres and determine orbits",
    "m09": "steer a launcher up and a lander down", "m10": "simulate, code and test a full vehicle"}
LABS = {                                                       # drone part: module of the lab, "This part prepares you to ...", link
    1: (None, "choose and check the parts of the drone", "tree/main/hardware"),
    2: (None, "work safely with batteries, motors and propellers", "tree/main/labs"),
    3: (3, "read the motion sensor at a fixed rate", "blob/main/labs/m03_imu_bringup.md"),
    4: (4, "record the motion sensor at rest for hours", "blob/main/labs/m04_imu_logging_allan.md"),
    5: (5, "describe the errors of your own sensor", "blob/main/labs/m05_gyro_noise_model.md"),
    6: (6, "run your attitude filter on the drone", "blob/main/labs/m06_mekf_on_drone.md"),
    7: (7, "hold the attitude on a test stand", "blob/main/labs/m07_attitude_test_stand.md"),
    8: (9, "hold the height and land", "blob/main/labs/m09_guided_landing.md"),
    9: (10, "take off, hover and land without a pilot", "blob/main/labs/m10_autonomous_hover.md")}
TOOLS = {                                                      # tools part: "... shows ...", what the learner should know, the program's own page
}
SHORT_DISCLAIMER = "For learning only, no warranty. Not checked or endorsed by the authors and organisations named as sources."
DISCLAIMER = (
    "This video is for learning only. It can contain errors and comes without any warranty. Do not use it as the only "
    "basis for decisions about real hardware, flights or safety. You use it at your own risk; liability is excluded as far as the law "
    "allows. The authors, publishers, agencies and companies named here have not checked, approved or endorsed this video, and "
    "ADCS Academy is not connected with them. Names and trademarks belong to their owners.")
DRONE_DISCLAIMER = (
    "Safety and law: drones can injure people, and lithium batteries can burn. This video cannot replace your own judgement. Read the "
    "safety section of each lab before you power anything. Rules and prices are as of December 2026 and for Germany. This is not legal "
    "advice: check the current rules where you live. No product shown is sponsored.")
TOOLS_DISCLAIMER = (
    "This is an independent video and not an official tutorial of the program. The makers of the program have not checked, approved or "
    "endorsed it. Programs change: the version that we used is named in the video.")
SAME = re.compile(r"(constants table|§ ?[\dA-Z][\d.]*(?!.*LuftVG)|pp?\. |Eqs?\. |Ch\. |Tables? |Figs?\. |App\. |Examples? |Problems? |Rule )")      # goes on with the source before


def catalogue() -> dict[str, dict]:
    """Our texts, with the module, in the order of the course."""
    texts = json.loads((ROOT / "tools" / "youtube.json").read_text())
    mods = {m["id"]: m for m in json.loads((ROOT / "site" / "modules.json").read_text())}
    return {k: {**v, "module": mods[k.split(".")[0]]} for k, v in texts.items()}


SERIES = {"h": ("Drone", "ADCS Academy Drone Series"), "t": ("Tools", "Space Mission Tools")}      # badge on the thumbnail, name of the playlist


def number(lid: str) -> str:
    """m01.L2 -> 1.2, h01.L3 -> Drone 3, t01.L1 -> Tools 1"""
    mod, les = lid.split(".L")
    return f"{SERIES[mod[0]][0]} {les}" if mod[0] in SERIES else f"{int(mod[1:])}.{les}"


def video_title(lid: str, title: str) -> str:
    n = number(lid)
    tail = f"{SERIES[lid[0]][1]}, Part {lid.split('.L')[1]}" if lid[0] in SERIES else f"Spacecraft ADCS & GNC Course {n}"
    return f"{title} | {tail}"


def stamp(seconds: float) -> str:
    s = int(seconds)
    return f"{s // 3600}:{s // 60 % 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"


def chapters(meta: dict) -> list[str]:
    """YouTube wants the first chapter at 0:00, at least three chapters, and at least 10 s for each."""
    lines, last = [], None
    for i, c in enumerate(meta["chapters"]):
        start = 0 if i == 0 else int(c["start"])
        if last is not None and start - last < 10:
            raise SystemExit(f"{meta['id']}: chapter '{c['title']}' starts less than 10 s after the one before")
        name = "Introduction" if i == 0 else re.sub(r"^\d+ · ", "", c["title"])
        lines.append(f"{stamp(start)} {name}")
        last = start
    if len(lines) < 3:
        raise SystemExit(f"{meta['id']}: fewer than three chapters")
    return lines


def own_source(part: str, lid: str) -> tuple[str, str] | None:
    """What the video shows for our own material, and what it means. None: the part is not our own material."""
    if m := re.match(r"m(\d\d)\.L(\d)\b", part):
        return m[0], "Lecture of this course (m: module, L: lecture)"
    for name, meaning in (("labs", "Lab instructions of this course, folder labs"),
                          ("lesson", f"Written lesson of this lecture, folder lessons/{lid.split('.')[0]}"),
                          ("hardware guide", "Guide of this course, hardware/drone.md"),
                          ("buying guide", "Guide of this course, hardware/sourcing-germany.md")):
        if re.match(name + r"\b", part):
            return name, meaning
    return None


def sources(meta: dict) -> list[str]:
    """Every source of the lecture in the order of the first use: [the short name that the video shows], then the full
    reference. Raises on a citation without an entry."""
    full = json.loads((ROOT / "tools" / "youtube-sources.json").read_text())
    keys = sorted(full, key=len, reverse=True)                  # "Chen et al. 2018" before "Chen et al."
    names: dict[str, list[str]] = {}                            # full reference -> its short names in this video
    for cite in (c["cite"] for c in meta["sources"]):
        for part in filter(None, (x.strip() for x in cite.split(";"))):
            key = next((k for k in keys if re.match(re.escape(k) + r"(?!\w)", part)), None)
            hit = (key, full[key]) if key else own_source(part, meta["id"])
            if hit:
                short = names.setdefault(hit[1], [])
                short += [hit[0]] if hit[0] not in short else []
            elif not SAME.match(part):
                raise SystemExit(f"{meta['id']}: the source '{part}' is not in tools/youtube-sources.json")
    return [" or ".join(f"[{n}]" for n in short) + f" {reference}" for reference, short in names.items()]


def description(lid: str, meta: dict, text: dict, following: str | None) -> str:
    folder = lid.split(".")[0]
    mod = next(m for m in json.loads((ROOT / "site" / "modules.json").read_text()) if m["id"] == folder)
    n = int(lid[-1])
    if folder == "h01":
        lab, task, link = LABS[n]
        place = (f"This is part {n} of {mod['lessons']} of the Drone Series, the hands-on part of ADCS Academy. In it, your own code flies "
                 f"a small drone of about 50 g. This part prepares you to {task}. It is made for learners of the course who want to see "
                 "their code work on real hardware. You need basic Python"
                 + (f", some C and the lessons up to Module {lab}." if lab else " and some C. You order the parts in Module 2 of the course."))
        practise = f"The written instructions for this part are free to read:\n{COURSE}/{link}"
        last = "This is the last part of the series. The lectures of the course on this channel explain the theory behind it."
    elif folder == "t01":
        shows, know, page = TOOLS[n]
        place = (f"This is part {n} of Space Mission Tools, a series of ADCS Academy about programs that real missions use. This part shows "
                 f"{shows}. It is made for students, engineers and everybody who wants to understand such a program before the first try. "
                 f"{know}")
        practise = (f"The program and its documentation are free, by its own makers:\n{page}\n\n"
                    f"Our script and the list of what comes from which source:\n{COURSE}/tree/main/lectures/t01")
        last = "This is the newest part of the series. The lectures of the course on this channel explain the theory behind it."
    else:
        place = (f"This is lecture {n} of {mod['lessons']} in Module {int(folder[1:])}, \"{mod['title']}\", of a free course on spacecraft "
                 f"attitude control and GNC. In this module you learn to {GOALS[folder]}. The course is made for students, engineers and "
                 "everybody who wants to understand how spacecraft find their way. You need vectors, matrices, derivatives and basic Python"
                 + (" and C" if folder == "m10" else "") + ", but no knowledge of spacecraft. "
                 + ("This first lecture is the place to start." if lid == "m01.L1" else "If you are new here, start with lecture 1.1."))
        practise = ("You learn the most when you write the code yourself. Each lecture has a short lesson and exercises, and the course "
                    f"checks your code at once:\n{COURSE}/tree/main/lessons/{folder}")
        last = "This is the last lecture of the course. The Drone Series on this channel uses the same methods on a real drone."
    unnamed = any(SAME.match(x.strip()) for c in meta["sources"] for x in c["cite"].split(";"))
    series = ("It has 42 lectures and this drone series. " if folder == "h01" else
              "It has 42 lectures, nine drone videos and this series about tools. " if folder == "t01" else
              "Engineers call this ADCS (attitude determination and control system) and GNC (guidance, navigation and control). The 42 "
              "lectures lead from the first rotation matrix to a complete simulated vehicle, and nine more videos bring the methods to a "
              "small drone. ")
    parts = [
        f"{text['lead']}, explained step by step with animations.",     # the words that people search for come first
        text["about"],
        place,
        practise,
        f"Next in the playlist: {following}" if following else last,
        "Chapters\n" + "\n".join(chapters(meta)),
        "About ADCS Academy\nThis channel teaches how a spacecraft knows where it points, and how it turns, flies and lands. "
        f"{series}Lessons, exercises, exams, a textbook and apps are free and open source:\n{COURSE}",
        "Sources\nThe short name at the top right of the video stands for:\n"
        + "\n".join(f"- {x}" for x in sources(meta))
        + "\nAfter the name, the video shows the place: § section, p. page, Ch. chapter, Eq. equation."
        + (" A place without a name belongs to the source before it." if unnamed else ""),
        "Disclaimer\n" + {"h01": DRONE_DISCLAIMER + "\n", "t01": TOOLS_DISCLAIMER + "\n"}.get(folder, "") + DISCLAIMER,
        "How this video was made\nThe narrator is an AI voice, modelled on the author's own voice with the author's consent. "
        "Scripts and animations were made with the help of AI and checked against the sources. The pictures are drawn by our own code. "
        "Tools: Manim, LaTeX, FFmpeg, the font Inter, Chatterbox Turbo (Resemble AI), DeepFilterNet."
        + ("" if folder in ("h01", "t01") else " Map outlines, where shown: Natural Earth."),
        "Licence\nYou may share this video unchanged, with credit to ADCS Academy, and not for money (CC BY-NC-ND 4.0). "
        "The course code has the MIT licence.",
        f"Questions and corrections are welcome in the comments or here:\n{COURSE}/issues",
    ]
    out = "\n\n".join(parts)
    if len(out.encode()) > 5000 or re.search("[<>]", out):
        raise SystemExit(f"{lid}: description too long ({len(out.encode())} bytes) or with < or >")
    return out


def clean_vtt(text: str) -> str:
    """Some cues start a few hundredths before the one before ends. Then two lines are shown at once."""
    sec = lambda t: sum(float(x) * f for x, f in zip(t.split(":"), (3600, 60, 1)))              # noqa: E731
    fmt = lambda s: f"{int(s // 3600):02d}:{int(s // 60 % 60):02d}:{s % 60:06.3f}"              # noqa: E731
    head, *blocks = text.strip().split("\n\n")
    cues = []
    for b in blocks:
        time, *lines = b.split("\n")
        start, end = (sec(t) for t in time.split(" --> "))
        cues.append([start, end, "\n".join(lines)])
    for a, b in zip(cues, cues[1:]):
        a[1] = min(a[1], b[0]) if b[0] > a[0] else a[1]
    return "\n\n".join([head, *(f"{fmt(a)} --> {fmt(b)}\n{t}" for a, b, t in cues)]) + "\n"


# ---------------------------------------------------------------- pictures

def font(size: int, weight: str = "Regular"):
    from PIL import ImageFont
    return ImageFont.truetype(str(FONTS / f"Inter-{weight}.otf"), size)


def logo(size: int, name: str = "tools/youtube-logo.png"):      # site/icons/logo.svg as a picture without background
    from PIL import Image
    return Image.open(ROOT / name).convert("RGBA").resize((size, size), Image.LANCZOS)


def wrap(draw, text: str, f, width: int) -> list[str]:
    lines = [""]
    for word in text.split():
        trial = f"{lines[-1]} {word}".strip()
        if draw.textlength(trial, font=f) <= width or not lines[-1]:
            lines[-1] = trial
        else:
            lines.append(word)
    return lines


def frame_at(mp4: Path, seconds: float):
    from PIL import Image
    with tempfile.TemporaryDirectory() as d:
        png = Path(d) / "f.png"
        subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{seconds:.2f}", "-i", str(mp4), "-frames:v", "1", str(png)], check=True)
        return Image.open(png).convert("RGB")


def thumbnail(lid: str, text: dict, meta: dict, mp4: Path, out: Path) -> None:
    """1280 x 720: big words on the left, a picture from the lecture on the right."""
    from PIL import Image, ImageDraw
    second, *box = text["thumb"]                               # when in the lecture, then the part of the 1920 x 1080 frame
    if second >= meta["duration"]:
        raise SystemExit(f"{lid}: the thumbnail is at {second} s, after the end of the lecture")
    frame = frame_at(mp4, second)
    part = frame.crop(box)
    scale = min(660 / part.width, 640 / part.height)
    part = part.resize((round(part.width * scale), round(part.height * scale)), Image.LANCZOS)
    im = Image.new("RGB", (1280, 720), frame.getpixel((5, 5)))
    im.paste(part, (590 + (660 - part.width) // 2, (720 - part.height) // 2))
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, 14, 720), fill=YELLOW)
    badge = number(lid).upper()
    f = font(52, "Bold")
    d.rounded_rectangle((60, 56, 60 + d.textlength(badge, font=f) + 48, 134), 18, fill=YELLOW)
    d.text((84, 95), badge, font=f, fill=NAVY, anchor="lm")
    size = 100
    while True:
        f = font(size, "ExtraBold")
        lines = wrap(d, text["big"], f, 500)
        if len(lines) * size * 1.12 <= 400 and max(d.textlength(x, font=f) for x in lines) <= 520:
            break
        size -= 2
    y = 370 - (len(lines) - 1) * size * .56
    for line in lines:
        d.text((60, y), line, font=f, fill=WHITE, anchor="lm", stroke_width=6, stroke_fill=NAVY)
        y += size * 1.12
    im.paste(logo(72), (60, 600), logo(72))
    d.text((150, 637), CHANNEL, font=font(38, "SemiBold"), fill=GREY, anchor="lm")
    im.save(out, quality=92)


def note_picture(out: Path) -> None:
    """At the top left: subtitles and the player's buttons cover the bottom."""
    from PIL import Image, ImageDraw
    im = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
    d, f = ImageDraw.Draw(im), font(32, "Medium")
    lines = AI_NOTE.replace(", ", ",\n").split("\n")
    w = max(d.textlength(x, font=f) for x in lines)
    d.rounded_rectangle((36, 36, 84 + w, 148), 14, fill=(28, 44, 66, 235))
    for i, line in enumerate(lines):
        d.text((60, 70 + 44 * i), line, font=f, fill=WHITE, anchor="lm")
    im.save(out)


def end_card(out: Path, following: str | None) -> None:
    """The right half stays calm: YouTube's end screen (next video, subscribe) goes on top of it."""
    from PIL import Image, ImageDraw
    im = Image.new("RGB", (1920, 1080), NAVY)
    d = ImageDraw.Draw(im)
    im.paste(logo(150), (120, 130), logo(150))
    d.text((300, 205), CHANNEL, font=font(64, "Bold"), fill=WHITE, anchor="lm")
    d.text((120, 390), "Now do it yourself", font=font(76, "Bold"), fill=YELLOW, anchor="lm")
    for i, line in enumerate(("Write the code. It is checked at once.", "Free course, open source:")):
        d.text((120, 490 + 62 * i), line, font=font(42), fill=WHITE, anchor="lm")
    d.text((120, 640), COURSE.removeprefix("https://"), font=font(42, "SemiBold"), fill=BLUE, anchor="lm")
    small = [AI_NOTE, "Sources: on screen and in the description. Licence: CC BY-NC-ND 4.0", *wrap(d, SHORT_DISCLAIMER, font(30), 1000)]
    for i, line in enumerate(small):
        d.text((120, 1010 - 44 * (len(small) - 1 - i)), line, font=font(30), fill=GREY, anchor="lm")
    if following:
        d.text((1480, 250), "Next", font=font(44, "SemiBold"), fill=GREY, anchor="mm")
        lines = wrap(d, following, font(48, "Bold"), 640)
        for i, line in enumerate(lines):
            d.text((1480, 330 + 60 * i), line, font=font(48, "Bold"), fill=WHITE, anchor="mm")
    im.save(out)


# ---------------------------------------------------------------- video

def loudness(audio_args: list[str], filters: str = "") -> dict:
    """Integrated loudness and true peak."""
    run = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", *audio_args, "-vn", "-af",
                          f"{filters}ebur128=peak=true:framelog=quiet", "-f", "null", "-"], capture_output=True, text=True, check=True).stderr
    tail = run[run.rindex("Summary:"):]
    return {"lufs": float(re.search(r"I:\s+(-?[\d.]+) LUFS", tail)[1]), "peak": float(re.search(r"Peak:\s+(-?[\d.]+) dBFS", tail)[1])}


def video(mp4: Path, duration: float, card: Path, note: Path, out: Path) -> dict:
    gain = LOUDNESS - loudness(["-i", str(mp4)])["lufs"]
    total = duration + END_SECONDS
    # The limiter works on samples; 0.5 dB more room keeps the peaks between the samples below PEAK_DB.
    limit = 10 ** ((PEAK_DB - .5) / 20)
    graph = (
        f"[0:v]fps=30,format=yuv420p,setsar=1,trim=0:{duration:.3f},setpts=PTS-STARTPTS[talk];"
        f"[talk][2:v]overlay=0:0:enable='lt(t,{AI_SECONDS})':format=yuv420[lecture];"
        f"[1:v]fps=30,format=yuv420p,setsar=1,trim=0:{END_SECONDS},setpts=PTS-STARTPTS,fade=in:0:15[end];"
        "[lecture][end]concat=n=2:v=1:a=0[v];"
        f"[0:a]volume={gain:.2f}dB,alimiter=limit={limit:.4f}:attack=2:release=30:level=false:latency=true,"
        f"apad,atrim=0:{total:.3f}[a]")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(mp4), "-loop", "1", "-framerate", "30", "-t", str(END_SECONDS), "-i", str(card),
                    "-i", str(note), "-filter_complex", graph, "-map", "[v]", "-map", "[a]",
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-profile:v", "high", "-g", "60", "-bf", "2", "-pix_fmt", "yuv420p",
                    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
                    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-map_metadata", "-1", "-movflags", "+faststart", str(out)], check=True)
    probe = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(out)],
                                      capture_output=True, text=True, check=True).stdout)
    got = {"duration": round(float(probe["format"]["duration"]), 1), **loudness(["-i", str(out)])}
    if abs(got["duration"] - total) > .3 or abs(got["lufs"] - LOUDNESS) > 1 or got["peak"] > -.5:
        raise SystemExit(f"{out.name}: wrong result {got}, expected {total:.1f} s and {LOUDNESS} LUFS")
    return got


def details(course: Path) -> dict[str, dict]:
    """Title, length, chapters and sources of every video of the course that has texts here, in the order of the course."""
    titles, table = build_catalog.titles(course), build_catalog.table(course)
    return {k: {"id": k, "title": titles[k], **table[k]} for k in catalogue() if k in table}


def texts(course: Path) -> dict[str, dict]:
    """Title and description of every video of the course, and the title of the next one for the end card."""
    entries = catalogue()
    order, metas = list(entries), details(course)
    out = {}
    for lid, meta in metas.items():
        after = order[order.index(lid) + 1] if lid != order[-1] else None
        if after and after[0] != lid[0]:            # the last video of a series does not lead into the next series
            after = None
        if after and after not in metas:
            raise SystemExit(f"{lid}: {after} is missing in the course, its title is needed for the end card")
        following = metas[after]["title"] if after else None
        title = video_title(lid, meta["title"])
        if len(title) > 100:
            raise SystemExit(f"{lid}: title longer than 100 characters")
        out[lid] = {"id": lid, "title": title, "duration": meta["duration"] + END_SECONDS, "next": following,
                    "description": description(lid, meta, entries[lid], video_title(after, following) if after else None)}
    return out


def build(course: Path, out: Path, ids: list[str]) -> None:
    entries, metas, info, media = catalogue(), details(course), texts(course), course / "videos"
    out.mkdir(parents=True, exist_ok=True)
    for lid in ids or list(info):
        name = lid.replace(".", "-")
        meta = metas[lid]
        (out / f"{name}.vtt").write_text(clean_vtt((media / f"{name}.vtt").read_text()))
        thumbnail(lid, entries[lid], meta, media / f"{name}.mp4", out / f"{name}.jpg")
        with tempfile.TemporaryDirectory() as d:
            card, note = Path(d) / "card.png", Path(d) / "note.png"
            end_card(card, info[lid]["next"])
            note_picture(note)
            got = video(media / f"{name}.mp4", meta["duration"], card, note, out / f"{name}.mp4")
        print(f"{lid}: {got['duration']} s, {got['lufs']} LUFS, peak {got['peak']} dB, "
              f"{(out / f'{name}.mp4').stat().st_size / 1e6:.0f} MB", flush=True)


def brand(out: Path) -> None:
    """Channel picture (800 x 800) and banner (2560 x 1440; phones show only the middle 1546 x 423)."""
    import random

    from PIL import Image, ImageDraw
    out.mkdir(parents=True, exist_ok=True)
    pic = Image.new("RGB", (800, 800), NAVY)
    icon = logo(800, "site/icons/icon-512.png")
    pic.paste(icon, (0, 0), icon)
    pic.save(out / "channel-picture.png")
    im = Image.new("RGB", (2560, 1440), NAVY)
    d, rnd = ImageDraw.Draw(im), random.Random(7)
    for _ in range(420):
        x, y, r, c = rnd.randrange(2560), rnd.randrange(1440), rnd.choice((1, 1, 2, 3)), rnd.randrange(70, 190)
        d.ellipse((x - r, y - r, x + r, y + r), fill=(c, c, min(255, c + 20)))
    d.rectangle((507, 508, 2053, 932), fill=NAVY)
    im.paste(logo(300), (620, 570), logo(300))
    d.text((980, 640), CHANNEL, font=font(120, "Bold"), fill=WHITE, anchor="lm")
    d.text((984, 750), "Spacecraft attitude, orbits, guidance, control", font=font(44, "Medium"), fill=YELLOW, anchor="lm")
    d.text((984, 818), "Free course with exercises, open source", font=font(40), fill=GREY, anchor="lm")
    im.save(out / "channel-banner.png")


def plan(wanted: str) -> list[str]:
    """Groups of up to three lectures, one group for each job. Raises on an unknown id."""
    known, ids = list(catalogue()), []
    for w in wanted.replace(",", " ").split() or ["all"]:
        hit = [k for k in known if w == "all" or k == w or k.split(".")[0] == w]
        if not hit:
            raise SystemExit(f"unknown lecture: {w}")
        ids += [k for k in hit if k not in ids]
    return [" ".join(ids[i:i + 3]) for i in range(0, len(ids), 3)]


def main(argv: list[str]) -> int:
    if argv[:1] == ["brand"] and len(argv) == 2:
        brand(Path(argv[1]))
    elif argv[:1] == ["plan"] and len(argv) == 2:
        print("groups=" + json.dumps(plan(argv[1])))
    elif argv[:1] == ["texts"] and len(argv) == 3:
        Path(argv[2]).write_text(json.dumps(list(texts(Path(argv[1])).values()), indent=1, ensure_ascii=False) + "\n")
    elif argv[:1] == ["build"] and len(argv) >= 3:
        build(Path(argv[1]), Path(argv[2]), argv[3:])
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
