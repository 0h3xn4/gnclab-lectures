#!/usr/bin/env bash
# Assemble the app's web files: the app (site/), the videos of the course repository
# placed at mNN/LN.ext, the lecture catalogue, and the course bundle.
# Usage: tools/assemble_site.sh <out dir> <course repo>
set -euo pipefail
OUT=$1; COURSE=$2
rm -rf "$OUT"; mkdir -p "$OUT"
cp -r site/. "$OUT/"
python3 tools/build_catalog.py "$OUT" "$COURSE"
python3 tools/build_course.py "$COURSE" "$OUT"
# Python in the app (drills, derivations, explorers): needs npm ci --prefix tools/pyodide.
if [ -z "${NO_PYODIDE:-}" ]; then
  python3 tools/fetch_pyodide.py "$OUT/pyodide"
  # compiled packages start faster; the same Python version as in Pyodide
  python3.13 tools/compile_wheels.py "$OUT/pyodide"
fi
du -sh "$OUT"
