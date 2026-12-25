"""Transcribes finished narration packs passage by passage and lists every difference from the script (temporary)."""
import json, os, re, subprocess, sys
from pathlib import Path
import numpy as np
course = Path(sys.argv[1])
sys.path[:0] = [str(course), str(course / "lectures" / "pipeline")]
import narrate
from gnclab.audio_audit import _model, _transcribe, compare
m, out = _model(sys.argv[2]), open(sys.argv[3], "w")
pad = np.zeros(4800, np.float32)
for l in sys.argv[4:]:
    d = Path("voice") / l
    for k, b in json.loads((d / "narration.json").read_text())["blocks"].items():
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(d / b["file"]), "-f", "f32le", "-ac", "1", "-ar", "16000", "-"],
                             capture_output=True, check=True).stdout
        said = " ".join(w.strip() for _, _, w in _transcribe(m, np.concatenate([pad, np.frombuffer(raw, np.float32), pad])))
        c = compare(narrate.reference(b["said"]), re.sub(r"(?<=\d) -(?=\d)", " ", said))
        out.write(json.dumps({"l": l, "k": k, "diffs": c["diffs"] if c else [], "heard": said}) + "\n")
        out.flush()
