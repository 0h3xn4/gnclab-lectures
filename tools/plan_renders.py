#!/usr/bin/env python3
"""Choose the lectures that the render workflow renders.

Usage: python3 tools/plan_renders.py <course checkout> <selection> <published dir>

<selection>: "new-or-changed" (default), "all", or ids such as "m07.L1 m09"
(a module id selects all its lectures).
<published dir>: the mNN-LN.json files of the "media" release (may be empty).
A lecture is "changed" when the git blob hash of its script differs from the
"source_blob" stored at its last render.
Prints GitHub step outputs: matrix=<json list> and any=true|false.
"""
import json
import subprocess
import sys
from pathlib import Path


def blob(course: Path, rel: str) -> str:
    return subprocess.run(["git", "-C", str(course), "hash-object", rel], capture_output=True, text=True,
                          check=True).stdout.strip()


def lectures(course: Path) -> list[dict]:
    out = []
    for py in sorted((course / "lectures").glob("m[0-9][0-9]/L[0-9]*_*.py")):
        rel = py.relative_to(course).as_posix()
        mod, les = py.parent.name, py.name.split("_")[0]
        out.append({"id": f"{mod}.{les}", "asset": f"{mod}-{les}", "script": rel, "blob": blob(course, rel)})
    return out


def main() -> int:
    course, selection, published = Path(sys.argv[1]), sys.argv[2].strip() or "new-or-changed", Path(sys.argv[3])
    todo = []
    for lec in lectures(course):
        if selection == "all":
            pick = True
        elif selection == "new-or-changed":
            meta = published / f"{lec['asset']}.json"
            pick = not meta.exists() or json.loads(meta.read_text()).get("source_blob") != lec["blob"]
        else:
            words = selection.replace(",", " ").split()
            pick = lec["id"] in words or lec["id"].split(".")[0] in words
        if pick:
            todo.append(lec)
    print("selected:", " ".join(t["id"] for t in todo) or "none", file=sys.stderr)
    print(f"matrix={json.dumps(todo)}")
    print(f"any={'true' if todo else 'false'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
