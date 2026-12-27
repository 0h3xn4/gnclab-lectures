#!/usr/bin/env python3
"""Give a finished lecture video a new sound track. The pictures stay as they are.

Usage: python3 tools/new_sound.py <old folder> <pack> <new folder> <asset>

<old folder>: <asset>.mp4 and <asset>.json of the media release. <pack>: narration pack with the same words at
the same times (narration.json with "pre": seconds of sound before the old start of a passage).
Every passage is compared with the old sound: a difference in time of more than 8 ms is an error.
A passage with "again" in the pack holds sentences that were spoken again, so it is not compared.
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

SR = 24000
LATE = 0.0207                     # s; the old sound is one AAC frame late


def sound(path) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-map", "0:a", "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32)


def lag(old: np.ndarray, new: np.ndarray) -> tuple[float, float]:
    """Seconds by which new is late, and how similar both are (0 to 1)."""
    n = 1 << int(np.ceil(np.log2(len(old) + len(new))))
    c = np.fft.irfft(np.fft.rfft(new, n) * np.conj(np.fft.rfft(old, n)), n)
    i = int(np.argmax(c))
    return (i if i < n // 2 else i - n) / SR, float(c[i] / np.sqrt((old @ old) * (new @ new) + 1e-9))


def main() -> int:
    old, pack, new, asset = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4]
    meta, blocks = json.loads((old / f"{asset}.json").read_text()), json.loads((pack / "narration.json").read_text())["blocks"]
    before = sound(old / f"{asset}.mp4")
    track, worst, least, again = np.zeros(len(before) + SR, np.float32), 0.0, 1.0, 0
    assert {n["id"] for n in meta["narration"]} == set(blocks), "other passages"
    for n in meta["narration"]:
        b, a = blocks[n["id"]], sound(pack / blocks[n["id"]]["file"])
        assert n["text"] == b["said"], f"{n['id']}: other words"
        at = int(round((n["start"] - b["pre"] + LATE) * SR))
        if at < 0:
            a, at = a[-at:], 0
        track[at:at + len(a)] += a
        late, same = lag(before[at:at + len(a)], a[:len(before) - at])
        if "again" in b:                                  # sentences that were spoken again
            again += len(b["again"])
            continue
        worst, least = max(worst, abs(late)), min(least, same)
        assert abs(late) < 0.008 and same > 0.8, f"{n['id']}: {late * 1000:.1f} ms late, similarity {same:.2f}"
    new.mkdir(parents=True, exist_ok=True)
    out = new / f"{asset}.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(old / f"{asset}.mp4"), "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-",
                    "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-ar", "48000", "-c:a", "aac", "-b:a", "64k",
                    "-movflags", "+faststart", str(out)], input=np.clip(track[:len(before)], -1, 1).tobytes(), check=True)
    meta["size_bytes"] = out.stat().st_size
    (new / f"{asset}.json").write_text(json.dumps(meta, indent=1, ensure_ascii=False))
    print(f"{asset}: {len(blocks)} passages, at most {worst * 1000:.1f} ms off, similarity at least {least:.2f}, {again} sentences spoken again, "
          f"{len(before) / SR:.1f} s, {out.stat().st_size / 1e6:.1f} MB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
