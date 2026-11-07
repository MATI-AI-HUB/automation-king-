#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
command -v ffmpeg >/dev/null
command -v ffprobe >/dev/null
ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "testsrc2=size=640x360:rate=30:duration=2" \
  -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
  -shortest -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac "$TMP/source.mp4"
printf '1\n00:00:00,000 --> 00:00:02,000\nবাংলার ভয়েস পরীক্ষামূলক সংবাদ ভিডিও\n' > "$TMP/captions.srt"
PRESET=ultrafast CRF=28 bash "$ROOT/scripts/video-factory/render.sh" \
  --input "$TMP/source.mp4" --audio "$TMP/source.mp4" --captions "$TMP/captions.srt" --format vertical --output "$TMP/vertical.mp4"
bash "$ROOT/scripts/video-factory/qc.sh" "$TMP/vertical.mp4" vertical
PRESET=ultrafast CRF=28 bash "$ROOT/scripts/video-factory/render.sh" \
  --input "$TMP/source.mp4" --audio "$TMP/source.mp4" --captions "$TMP/captions.srt" --format landscape --output "$TMP/landscape.mp4"
bash "$ROOT/scripts/video-factory/qc.sh" "$TMP/landscape.mp4" landscape
# Corruption/truncation must fail the decode gate.
head -c 4096 "$TMP/vertical.mp4" > "$TMP/truncated.mp4"
if bash "$ROOT/scripts/video-factory/qc.sh" "$TMP/truncated.mp4" vertical >/dev/null 2>&1; then
  echo "FAIL: truncated MP4 unexpectedly passed QC" >&2
  exit 1
fi
echo "Video factory render smoke tests PASS"
