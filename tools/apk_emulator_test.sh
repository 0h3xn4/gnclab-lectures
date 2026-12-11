#!/usr/bin/env bash
# Install the debug .apk on the running emulator, start it, and run the smoke test.
# Usage: tools/apk_emulator_test.sh <debug apk> <out dir>
set -euo pipefail
APK=$1; OUT=$2
mkdir -p "$OUT"
adb wait-for-device
timeout 900 adb install -r -t "$APK"
adb shell am start -W -n net.gnclab.lectures/.MainActivity
for i in $(seq 1 30); do
  PID=$(adb shell pidof net.gnclab.lectures | tr -d '\r' || true)
  [ -n "$PID" ] && adb shell cat /proc/net/unix | grep -q "webview_devtools_remote_$PID" && break
  sleep 2
done
echo "app pid: $PID"
adb forward tcp:9222 "localabstract:webview_devtools_remote_$PID"
NODE_PATH=/tmp/pw/node_modules node tools/apk_smoke_test.cjs "$OUT"
