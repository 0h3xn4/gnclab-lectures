#!/usr/bin/env python3
"""Put the videos of the course into the app and build lectures.json, the app's catalogue.

Usage: python3 tools/build_catalog.py <site dir> <course repo>

The course repository holds the videos and subtitles (videos/mNN-LN.mp4, .vtt), the posters
(adcs_academy/app/static/posters/) and videos.txt with length, chapters and sources of each video.
They are copied to <site dir>/mNN/LN.*; modules.json must be in <site dir> already.
"""
import json
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path


def titles(course: Path) -> dict[str, str]:
    """Lecture id -> title, from the first line of each lecture script."""
    out = {}
    for script in (course / "lectures").glob("[mht][0-9][0-9]/L*.script.md"):
        m = re.match(r"# ([mht]\d\d\.L\d+) (.+)", script.read_text(encoding="utf-8"))
        out[m[1]] = m[2].strip()
    return out


def table(course: Path) -> dict[str, dict]:
    """adcs_academy/app/videos.txt of the course (format: adcs_academy/app/lectures.py)."""
    out: dict[str, dict] = {}
    for line in (course / "adcs_academy" / "app" / "videos.txt").read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        if line.startswith("  "):
            kind, time, text = line.strip().split(" ", 2)
            if kind == "chapter":
                out[lid]["chapters"].append({"title": text, "start": float(time)})
            else:
                out[lid]["sources"].append({"time": float(time), "cite": text})
        else:
            lid, duration = line.split()[:2]
            out[lid] = {"duration": float(duration), "script": line.split()[4], "chapters": [], "sources": []}
    return out


def build(site: Path, course: Path) -> dict:
    modules = json.loads((site / "modules.json").read_text())
    names, videos = titles(course), table(course)
    out = {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "modules": []}
    for mod in modules:
        lectures = []
        ids = sorted((lid for lid in videos if lid.startswith(mod["id"] + ".")), key=lambda x: int(x.split(".L")[1]))
        for lid in ids:
            m, les = lid.split(".")
            (site / m).mkdir(exist_ok=True)
            files = {"video": course / "videos" / f"{m}-{les}.mp4", "subtitles": course / "videos" / f"{m}-{les}.vtt",
                     "poster": course / "adcs_academy" / "app" / "static" / "posters" / f"{m}-{les}.jpg"}
            paths = {}
            for key, src in files.items():
                paths[key] = f"{m}/{les}{src.suffix}"
                shutil.copyfile(src, site / paths[key])
            v = videos[lid]
            lectures.append({
                "id": lid, "n": int(les[1:]), "title": names[lid], "duration": v["duration"],
                "size_bytes": files["video"].stat().st_size, **paths,
                "chapters": v["chapters"], "sources": v["sources"],
            })
        out["modules"].append({**mod, "lectures": lectures})
    return out


def main() -> int:
    site = Path(sys.argv[1])
    cat = build(site, Path(sys.argv[2]))
    (site / "lectures.json").write_text(json.dumps(cat, indent=1, ensure_ascii=False) + "\n")
    n = sum(len(m["lectures"]) for m in cat["modules"])
    size = sum(lec["size_bytes"] for m in cat["modules"] for lec in m["lectures"])
    print(f"lectures.json: {n} lectures, {size / 1e6:.0f} MB of video")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
