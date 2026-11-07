#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "Usage: $0 --input FILE --audio FILE --output FILE [--captions FILE] [--format vertical|landscape]" >&2
  exit 2
}
INPUT="" AUDIO="" OUTPUT="" CAPTIONS="" FORMAT="vertical"
while (($#)); do
  case "$1" in
    --input) INPUT="${2:?}"; shift 2 ;;
    --audio) AUDIO="${2:?}"; shift 2 ;;
    --output) OUTPUT="${2:?}"; shift 2 ;;
    --captions) CAPTIONS="${2:?}"; shift 2 ;;
    --format) FORMAT="${2:?}"; shift 2 ;;
    *) usage ;;
  esac
done
[[ -s "$INPUT" && -s "$AUDIO" && -n "$OUTPUT" ]] || usage
command -v ffmpeg >/dev/null || { echo "ffmpeg is required" >&2; exit 127; }
mkdir -p "$(dirname "$OUTPUT")"

case "$FORMAT" in
  vertical) SIZE="1080:1920";;
  landscape) SIZE="1920:1080";;
  *) usage;;
esac

# Keep a deterministic, compatibility-first H.264/AAC MP4. Use a curated
# single visual source per scene; editorial sequencing belongs in the script.
VF="scale=${SIZE}:force_original_aspect_ratio=increase,crop=${SIZE},setsar=1,fps=30"
if [[ -n "$CAPTIONS" ]]; then
  [[ -s "$CAPTIONS" ]] || { echo "Caption file not found: $CAPTIONS" >&2; exit 2; }
  # Keep caption filenames simple (letters, digits, dot, underscore, dash).
  [[ "$CAPTIONS" =~ ^[A-Za-z0-9_./-]+$ ]] || { echo "Use a simple relative caption path" >&2; exit 2; }
  VF="$VF,subtitles=$CAPTIONS"
fi

ffmpeg -hide_banner -y -i "$INPUT" -i "$AUDIO" \
  -map 0:v:0 -map 1:a:0 -vf "$VF" -shortest \
  -c:v libx264 -preset "${PRESET:-medium}" -crf "${CRF:-22}" \
  -pix_fmt yuv420p -profile:v high -level 4.1 \
  -c:a aac -b:a "${AUDIO_BITRATE:-128k}" -ar 48000 \
  -movflags +faststart -max_muxing_queue_size 2048 "$OUTPUT"

test -s "$OUTPUT"
echo "Rendered: $OUTPUT ($(du -h "$OUTPUT" | cut -f1))"
