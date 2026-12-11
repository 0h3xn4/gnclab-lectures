#!/usr/bin/env python3
"""Build lectures.json, the app's catalogue, from the render output.

Usage: python3 tools/build_catalog.py <site dir>

<site dir> holds mNN/LN.{mp4,vtt,jpg,json} as written by
`python -m gnclab.lecture_anim ... --out <site dir>` and modules.json.
Only fields that the app shows are copied: no narration text, no QA data.
"""
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path


def build(site: Path) -> dict:
    modules = json.loads((site / "modules.json").read_text())
    out = {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "modules": []}
    for mod in modules:
        lectures = []
        for meta_file in sorted((site / mod["id"]).glob("L*.json"), key=lambda p: int(re.sub(r"\D", "", p.stem))):
            meta = json.loads(meta_file.read_text())
            if not (site / meta["video"]).exists():
                print(f"skip {meta_file}: video missing", file=sys.stderr)
                continue
            seen, sources = set(), []
            for c in meta.get("citations", []):
                if c["cite"] not in seen:
                    seen.add(c["cite"])
                    sources.append({"time": c["time"], "cite": c["cite"]})
            lectures.append({
                "id": meta["id"], "n": int(meta["id"].split(".L")[1]), "title": meta["title"],
                "duration": meta["duration"], "size_bytes": (site / meta["video"]).stat().st_size,
                "video": meta["video"], "subtitles": meta["subtitles"], "poster": meta["poster"],
                "chapters": meta.get("chapters", []), "sources": sources,
            })
        out["modules"].append({**mod, "lectures": lectures})
    return out


def main() -> int:
    site = Path(sys.argv[1])
    cat = build(site)
    (site / "lectures.json").write_text(json.dumps(cat, indent=1, ensure_ascii=False) + "\n")
    n = sum(len(m["lectures"]) for m in cat["modules"])
    size = sum(lec["size_bytes"] for m in cat["modules"] for lec in m["lectures"])
    print(f"lectures.json: {n} lectures, {size / 1e6:.0f} MB of video")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
