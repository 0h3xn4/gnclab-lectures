#!/usr/bin/env python3
"""Make pauses in a finished lecture video longer. The pictures are not encoded again.

Usage: python3 tools/longer_pause.py <old folder> <pack> <new folder> <asset> <pauses.json>

<old folder>: <asset>.mp4, .json and .vtt of the media release. <pack>: its narration pack (voice/<asset>).
<pauses.json>: {"seconds": 1.5, "after": {"m01-L1": ["open.4", ...]}}: at least so many seconds between the last
word of these passages and the next word. The last picture of the passage stays longer; everything later moves.
"""
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from new_sound import LATE, SR, lag, sound  # noqa: E402

FPS = 30
LEAD = {"normal": 0.0, "plain": 0.15, "key": 0.45, "question": 0.15}     # gnclab.narration.PAUSES


def plan(narration: list, after: list, seconds: float) -> list[tuple[float, float]]:
    """(time in the old video, seconds to add), on whole frames."""
    out = []
    for a, b in zip(narration, narration[1:]):
        more = round((seconds - (b["start"] - a["end"])) * FPS) / FPS
        if a["id"] in after and more > 0:
            out.append((round((b["start"] - LEAD[b["tone"]]) * FPS) / FPS, more))
    return out


def frames(f: Path) -> tuple[np.ndarray, str]:
    """(pts, dts) of all pictures in the order of the file, and the checksum of the coded pictures."""
    t = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "packet=pts_time,dts_time", "-of", "csv=p=0",
                        str(f)], capture_output=True, text=True, check=True).stdout.split()
    md5 = subprocess.run(["ffmpeg", "-v", "error", "-i", str(f), "-map", "0:v", "-c", "copy", "-f", "h264", "-"], capture_output=True, check=True)
    return np.array([[float(x) for x in r.split(",")[:2]] for r in t]), hashlib.md5(md5.stdout).hexdigest()


def check(old: Path, new: Path, cuts: list, total: float) -> None:
    """Same pictures in the same order, longer only at the cuts, and picture and sound of the same length."""
    (a, same_a), (b, same_b) = frames(old), frames(new)
    assert same_a == same_b, "other pictures"
    assert (np.diff(b[:, 1]) > 0).all() and (b[:, 0] >= b[:, 1] - 1e-4).all(), "times out of order"
    x, y = np.sort(a[:, 0]), np.sort(b[:, 0])
    longer = np.diff(y) - np.diff(x)
    at = np.flatnonzero(longer > 1e-3)
    assert len(at) == len(cuts) and np.abs(longer[at] - [d for _, d in cuts]).max() < 1e-3, "pauses of another length"
    assert np.abs(x[at + 1] - [t for t, _ in cuts]).max() < 0.02 and np.abs(np.delete(longer, at)).max() < 1e-3, "pauses at another place"
    ends = [float(subprocess.run(["ffprobe", "-v", "error", "-select_streams", s, "-show_entries", "stream=duration", "-of", "csv=p=0",
                                  str(f)], capture_output=True, text=True, check=True).stdout.strip().strip(",")) for f in (old, new) for s in "va"]
    assert abs(ends[2] - ends[0] - total) < 0.05 and abs(ends[3] - ends[1] - total) < 0.05, f"lengths {ends}"


def main() -> int:
    old, pack, new, asset = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4]
    todo = json.loads(Path(sys.argv[5]).read_text())
    meta, blocks = json.loads((old / f"{asset}.json").read_text()), json.loads((pack / "narration.json").read_text())["blocks"]
    unknown = set(todo["after"][asset]) - {n["id"] for n in meta["narration"]}
    assert not unknown, f"no such passage: {unknown}"
    cuts = plan(meta["narration"], todo["after"][asset], todo["seconds"])

    def at(t: float) -> float:
        """The new time of a time in the old video (times in the data are rounded to 0.1 s)."""
        return round(t + sum(d for x, d in cuts if t >= x - 0.06), 3)

    before = sound(old / f"{asset}.mp4")
    total = sum(d for _, d in cuts)
    track, least, worst = np.zeros(len(before) + int((total + 1) * SR), np.float32), 1.0, 0.0
    assert {n["id"] for n in meta["narration"]} == set(blocks), "other passages"
    for n in meta["narration"]:
        b = blocks[n["id"]]
        assert n["text"] == b["said"], f"{n['id']}: other words"
        a = sound(pack / b["file"])
        i = int(round((n["start"] - b.get("pre", 0.0) + LATE) * SR))
        j = int(round((at(n["start"]) - b.get("pre", 0.0) + LATE) * SR))
        if i < 0:
            a, i, j = a[-i:], 0, 0
        late, same = lag(before[i:i + len(a)], a[:len(before) - i])
        assert abs(late) < 0.008 and same > 0.9, f"{n['id']}: {late * 1000:.1f} ms late, similarity {same:.2f}"
        least, worst = min(least, same), max(worst, abs(late))
        track[j:j + len(a)] += a
    new.mkdir(parents=True, exist_ok=True)
    out = new / f"{asset}.mp4"
    base = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=time_base", "-of", "csv=p=0",
                           str(old / f"{asset}.mp4")], capture_output=True, text=True, check=True).stdout.strip().strip(",")
    ticks = int(base.split("/")[1])
    assert base.startswith("1/") and ticks % FPS == 0, base

    def later(v: str) -> str:
        # half a frame of tolerance: a frame belongs to the later part if it starts at the cut
        return v + "".join(f"+gte({v},{round(x * ticks) - ticks // FPS // 2})*{round(d * ticks)}" for x, d in cuts)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(old / f"{asset}.mp4"), "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-",
                    "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-bsf:v", f"setts=pts='{later('PTS')}':dts='{later('DTS')}'",
                    "-ar", "48000", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", str(out)],
                   input=np.clip(track[:len(before) + int(total * SR)], -1, 1).tobytes(), check=True)

    meta["duration"] = round(meta["duration"] + total, 3)
    for c in meta["chapters"]:
        c["start"] = at(c["start"])
    for key in ("citations", "long_silences", "long_stills", "late_cues", "visual_findings"):
        for c in meta.get(key, []):
            for k in {"time", "start"} & set(c):
                c[k] = at(c[k])
    for n in meta["narration"]:
        n["start"], n["end"] = at(n["start"]), at(n["end"])
    meta["size_bytes"] = out.stat().st_size
    if asset in todo.get("blobs", {}):              # [source_blob before, after]: the script now has the marks
        was, now = todo["blobs"][asset]
        assert meta["source_blob"] in (was, now), "the video was made from another script"
        meta["source_blob"] = now
    (new / f"{asset}.json").write_text(json.dumps(meta, indent=1, ensure_ascii=False))

    def stamp(m) -> str:
        h, mi, s = m[0].split(":") if m[0].count(":") == 2 else ("0", *m[0].split(":"))
        t = round(at(int(h) * 3600 + int(mi) * 60 + float(s)) * 1000)
        return f"{t // 3600000:02d}:{t // 60000 % 60:02d}:{t // 1000 % 60:02d}.{t % 1000:03d}"
    lines = (old / f"{asset}.vtt").read_text(encoding="utf-8").splitlines(keepends=True)
    (new / f"{asset}.vtt").write_text("".join(re.sub(r"(?:\d+:)?\d\d:\d\d\.\d{3}", stamp, x) if "-->" in x else x for x in lines), encoding="utf-8")
    check(old / f"{asset}.mp4", out, cuts, total)
    gaps = [b["start"] - a["end"] for a, b in zip(meta["narration"], meta["narration"][1:]) if a["id"] in todo["after"][asset]]
    assert min(gaps) > todo["seconds"] - 0.04, gaps
    print(f"{asset}: {len(cuts)} pauses, {total:.1f} s longer, {meta['duration']:.1f} s, sound at most {worst * 1000:.1f} ms off, "
          f"similarity at least {least:.2f}, {out.stat().st_size / 1e6:.1f} MB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
