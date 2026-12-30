#!/usr/bin/env bash
# Install everything that renders the lectures (Ubuntu, CI or a cloud machine).
# Usage: tools/setup-render.sh <path to adcs-academy checkout> [--no-voice]
#   --no-voice: the narration comes from a narration pack, so no voice model is installed.
# Afterwards: source <course>/lectures/build/render.env
set -euo pipefail
COURSE=$(cd "$1" && pwd)
B="$COURSE/lectures/build"
mkdir -p "$B"
SUDO=""; [ "$(id -u)" = 0 ] || SUDO=sudo

# Runner images also list packages.microsoft.com, which this script does not need.
# It answered 403 at times (2026-12-15: renders of m07.L3 and m06.L4 failed), and
# one failed list makes apt-get update fail. Then drop that list and try again.
if ! $SUDO apt-get update -qq; then
  echo "::warning::apt-get update failed; trying again without packages.microsoft.com"
  $SUDO grep -rl packages.microsoft.com /etc/apt/sources.list.d/ 2>/dev/null | xargs -r $SUDO rm -f
  $SUDO apt-get update -qq
fi
PACKAGES="ffmpeg texlive-latex-base texlive-latex-extra texlive-fonts-recommended texlive-science dvisvgm fonts-inter
  libcairo2-dev libpango1.0-dev pkg-config"
# The download takes one minute, but one runner needed 33 minutes (2026-12-29, a slow
# mirror), another one got nothing in 50 minutes (2026-12-30). So stop it after five
# minutes and go on with Ubuntu's own server instead of the mirror of the runner.
for try in 1 2 3; do
  # shellcheck disable=SC2086
  $SUDO timeout 300 apt-get install -y -qq --download-only --no-install-recommends -o Acquire::Retries=3 $PACKAGES >/dev/null && break
  echo "::warning::download of the packages stopped (try $try)"
  $SUDO sed -i 's#[a-z0-9.-]*azure.archive.ubuntu.com#archive.ubuntu.com#g' /etc/apt/apt-mirrors.txt /etc/apt/sources.list \
    /etc/apt/sources.list.d/* 2>/dev/null || true
  $SUDO timeout 180 apt-get update -qq || true
done
# shellcheck disable=SC2086
$SUDO timeout 600 apt-get install -y -qq --no-install-recommends $PACKAGES >/dev/null

# Course tool with the lecture extras. PyAV 19 breaks faster-whisper 1.2.1.
python3 -m venv "$B/venv-adcs-academy"
"$B/venv-adcs-academy/bin/pip" install -q --upgrade pip
"$B/venv-adcs-academy/bin/pip" install -q -e "$COURSE[lectures]"
"$B/venv-adcs-academy/bin/pip" install -q --only-binary=:all: "av>=15,<19"

cat > "$B/render.env" <<ENV
export PATH="$B/venv-adcs-academy/bin:\$PATH"
export MPLBACKEND=Agg
ENV
if [ "${2:-}" = --no-voice ]; then
  echo "setup done (no voice model): source $B/render.env"
  exit 0
fi

# Phonon 31M voice (Apache-2.0) through the ptts command.
python3 -m venv "$B/venv-phonon"
"$B/venv-phonon/bin/pip" install -q ptts

hf() {  # hf <repo> <file> <dest dir>; plain curl, because the ptts downloader fails behind some proxies
  mkdir -p "$3/$(dirname "$2")"
  [ -s "$3/$2" ] || curl -sSfL --retry 4 -o "$3/$2" "https://huggingface.co/$1/resolve/main/$2"
}
M="$B/phonon-models"
for f in config.json default-voice.safetensors generation_config.json model.q8.gguf model.safetensors \
         processor_config.json tokenizer.json tokenizer.model tokenizer_config.json chat_template.jinja \
         tokenizer.5.0.0.json; do
  hf gradium/phonon-31m-en "$f" "$M/phonon"
done
hf gradium/phonon-voices voices.jsonl "$M/phonon-voices"
curl -sSf https://huggingface.co/api/models/gradium/phonon-voices \
  | python3 -c 'import json,sys; [print(s["rfilename"]) for s in json.load(sys.stdin)["siblings"] if s["rfilename"].startswith("voices/")]' \
  | while read -r f; do hf gradium/phonon-voices "$f" "$M/phonon-voices"; done

cat >> "$B/render.env" <<ENV
export ADCS_ACADEMY_TTS=phonon
export ADCS_ACADEMY_PTTS="$B/venv-phonon/bin/ptts"
export ADCS_ACADEMY_PHONON_MODELS="$M"
ENV
echo "setup done: source $B/render.env"
