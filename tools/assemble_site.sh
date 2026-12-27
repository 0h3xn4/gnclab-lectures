#!/usr/bin/env bash
# Assemble the app's web files: the app (site/), the rendered files from the
# "media" release (mNN-LN.ext, h01-LN.ext) placed at mNN/LN.ext, the lecture catalogue,
# and the course bundle built from the course repository.
# Usage: tools/assemble_site.sh <media dir> <out dir> [<course repo>]
#   Without <course repo> the app has lectures only.
set -euo pipefail
MEDIA=$1; OUT=$2; COURSE=${3:-}
rm -rf "$OUT"; mkdir -p "$OUT"
cp -r site/. "$OUT/"
shopt -s nullglob
for f in "$MEDIA"/[mh][0-9][0-9]-L*.*; do
  b=$(basename "$f"); mod=${b%%-*}; rest=${b#*-}
  mkdir -p "$OUT/$mod"; cp "$f" "$OUT/$mod/$rest"
done
python3 tools/build_catalog.py "$OUT"
if [ -n "$COURSE" ]; then
  python3 tools/build_course.py "$COURSE" "$OUT"
  # Python in the app (drills, derivations, explorers): needs npm ci --prefix tools/pyodide.
  if [ -z "${NO_PYODIDE:-}" ]; then
    python3 tools/fetch_pyodide.py "$OUT/pyodide"
  fi
fi
du -sh "$OUT"
