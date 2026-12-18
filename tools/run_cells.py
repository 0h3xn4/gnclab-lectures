#!/usr/bin/env python3
"""Run the "See it" code cells of one lesson and keep their output.

Usage: python3 tools/run_cells.py <cells.json> <out dir> <file prefix>

cells.json is a list of code strings, run in order in one namespace (as in a
notebook). Prints JSON: one list of outputs per cell, each output
{"type": "text", "text": ...} or {"type": "image", "file": <name>, "width": px,
"height": px}, and an
"error" output if the cell raised. Run it with tools/pyshim first on
PYTHONPATH (ipywidgets stand-in) and MPLBACKEND=Agg.
"""
import contextlib
import io
import json
import struct
import sys
import traceback
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

DPI = 110


def png_size(path: Path) -> tuple[int, int]:
    """Width and height of a PNG file, from its IHDR chunk."""
    with open(path, "rb") as f:
        head = f.read(24)
    return struct.unpack(">II", head[16:24])


def main() -> int:
    cells = json.loads(Path(sys.argv[1]).read_text())
    out_dir, prefix = Path(sys.argv[2]), sys.argv[3]
    out_dir.mkdir(parents=True, exist_ok=True)
    results, ns, count = [], {"__name__": "__main__"}, [0]

    for code in cells:
        outs, buf = [], io.StringIO()

        def flush():
            text = buf.getvalue()
            if text.strip():
                outs.append({"type": "text", "text": text.rstrip()})
            buf.seek(0)
            buf.truncate()

        def show(*_a, **_k):
            flush()
            for num in plt.get_fignums():
                fig = plt.figure(num)
                count[0] += 1
                name = f"{prefix}-{count[0]}.png"
                fig.savefig(out_dir / name, dpi=DPI, bbox_inches="tight")
                w, h = png_size(out_dir / name)
                outs.append({"type": "image", "file": name, "width": w, "height": h})
            plt.close("all")

        plt.show = show
        try:
            with contextlib.redirect_stdout(buf):
                exec(compile(code, "<cell>", "exec"), ns)
            show()
        except Exception:
            flush()
            plt.close("all")
            outs.append({"type": "error", "text": traceback.format_exc(limit=3)})
        results.append(outs)
    sys.stdout.write(json.dumps(results))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
