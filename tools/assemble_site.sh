#!/usr/bin/env bash
# Assemble the Pages site: the app (site/) plus the rendered files from the
# "media" release (mNN-LN.ext) placed at mNN/LN.ext, then the catalogue.
# Usage: tools/assemble_site.sh <media dir> <out dir>
set -euo pipefail
MEDIA=$1; OUT=$2
rm -rf "$OUT"; mkdir -p "$OUT"
cp -r site/. "$OUT/"
shopt -s nullglob
for f in "$MEDIA"/m[0-9][0-9]-L*.*; do
  b=$(basename "$f"); mod=${b%%-*}; rest=${b#*-}
  mkdir -p "$OUT/$mod"; cp "$f" "$OUT/$mod/$rest"
done
python3 tools/build_catalog.py "$OUT"
du -sh "$OUT"
