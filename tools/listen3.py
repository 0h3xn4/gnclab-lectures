"""Listens to whole narration packs with a small model, then to every sentence with a difference with a large one (temporary)."""
import difflib, json, re, subprocess, sys
from pathlib import Path
import numpy as np
course = Path(sys.argv[1])
sys.path[:0] = [str(course), str(course / "lectures" / "pipeline")]
import narrate
from faster_whisper import WhisperModel
from gnclab.audio_audit import _model, _transcribe, compare
norm = lambda w: re.sub(r"[^a-z0-9]", "", w.lower())
fix = lambda s: re.sub(r"(?<=\d) -(?=\d)", " ", s)
small, big, z = _model(sys.argv[2]), None, np.zeros(8000, np.float32)
out = open(sys.argv[3], "w")
for l in sys.argv[4:]:
    d = Path("voice") / l
    for k, b in json.loads((d / "narration.json").read_text())["blocks"].items():
        raw = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-i", str(d / b["file"]), "-f", "f32le", "-ac", "1", "-ar", "16000", "-"],
                                           capture_output=True, check=True).stdout, np.float32)
        heard = " ".join(w.strip() for _, _, w in _transcribe(small, np.concatenate([z, raw, z])))
        c = compare(narrate.reference(b["said"]), fix(heard))
        if not c or not c["diffs"]:
            continue
        W, T, S, s = b["said"].split(), b["words"], [], 0
        for i, w in enumerate(W):
            if i + 1 == len(W) or w[-1] in ".?!" and T[i + 1][0] - T[i][1] > .12:
                S.append((s, i + 1)); s = i + 1
        bad = set()
        for o, i, j, _, _ in difflib.SequenceMatcher(None, [norm(w) for w in W], [norm(w) for w in heard.split()], False).get_opcodes():
            if o != "equal":
                bad |= set(range(max(i - 1, 0), max(j, i + 1)))
        for s, e in S:
            if bad.isdisjoint(range(s, e)):
                continue
            big = big or WhisperModel("large-v3-turbo", device="cpu", compute_type="int8", download_root=sys.argv[2])
            t0 = (T[s - 1][1] + T[s][0]) / 2 if s else 0
            t1 = (T[e - 1][1] + T[e][0]) / 2 if e < len(T) else len(raw) / 16000
            x = np.concatenate([z, raw[int(t0 * 16000):int(t1 * 16000)], z])
            h = " ".join(g.text.strip() for g in big.transcribe(x, beam_size=5, language="en", condition_on_previous_text=False)[0])
            said = " ".join(W[s:e])
            c = compare(narrate.reference(said), fix(h))
            out.write(json.dumps({"l": l, "k": k, "diffs": c["diffs"] if c else [], "said": said, "heard": h}) + "\n")
            out.flush()
