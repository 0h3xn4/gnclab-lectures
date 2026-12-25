"""Second opinion of a large model on single sentences of the narration packs (temporary)."""
import json, re, subprocess, sys
from pathlib import Path
import numpy as np
course = Path(sys.argv[1])
sys.path[:0] = [str(course), str(course / "lectures" / "pipeline")]
import narrate
from faster_whisper import WhisperModel
from gnclab.audio_audit import compare
m = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8", download_root=sys.argv[2])
i, n = map(int, sys.argv[4].split("/"))
with open(sys.argv[3], "w") as out:
    for l, k, f, a, b, said in json.loads(Path("voice-sentences.json").read_text())[i::n]:
        raw = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-i", f"voice/{l}/{f}", "-f", "f32le", "-ac", "1", "-ar", "16000", "-"],
                                           capture_output=True, check=True).stdout, np.float32)
        z = np.zeros(8000, np.float32)
        x = np.concatenate([z, raw[int(a * 16000):int(b * 16000) if b else None], z])
        heard = " ".join(s.text.strip() for s in m.transcribe(x, beam_size=5, language="en", condition_on_previous_text=False)[0])
        c = compare(narrate.reference(said), re.sub(r"(?<=\d) -(?=\d)", " ", heard))
        out.write(json.dumps({"l": l, "k": k, "diffs": c["diffs"] if c else [], "said": said, "heard": heard}) + "\n")
        out.flush()
