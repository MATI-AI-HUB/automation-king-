#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "Usage: $0 --input FILE --audio FILE --output FILE --captions FILE [--format vertical|landscape]" >&2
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
[[ -s "$INPUT" && -s "$AUDIO" && -s "$CAPTIONS" && -n "$OUTPUT" ]] || usage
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
# Bangla-first social/news output must carry timed Bengali captions.
[[ "$CAPTIONS" =~ ^[A-Za-z0-9_./-]+$ ]] || { echo "Use a simple relative caption path" >&2; exit 2; }
python3 - "$CAPTIONS" <<'PY'
import pathlib, re, sys
path = pathlib.Path(sys.argv[1])
try:
    text = path.read_text(encoding="utf-8-sig")
except Exception as exc:
    raise SystemExit(f"Caption file must be valid UTF-8: {exc}")
if not re.search(r"[\u0980-\u09FF]", text):
    raise SystemExit("Caption file must contain Bengali script")
if not (re.search(r"\d{2}:\d{2}:\d{2}[,.]\d{2,3}", text) or re.search(r"\d+:\d{2}:\d{2}\.\d{2}", text)):
    raise SystemExit("Caption file must contain timed SRT or ASS cues")
PY
VF="$VF,subtitles=$CAPTIONS"

# Loop the approved visual source until the voice track ends; voice is the
# authoritative duration. Multi-scene sequencing remains an editorial input.
ffmpeg -hide_banner -y -stream_loop -1 -i "$INPUT" -i "$AUDIO" \
  -map 0:v:0 -map 1:a:0 -vf "$VF" -shortest \
  -c:v libx264 -preset "\${PRESET:-medium}" -crf "\${CRF:-22}" \
  -pix_fmt yuv420p -profile:v high -level 4.1 \
  -c:a aac -b:a "\${AUDIO_BITRATE:-128k}" -ar 48000 \
  -movflags +faststart -max_muxing_queue_size 2048 "$OUTPUT"


test -s "$OUTPUT"
echo "Rendered: $OUTPUT ($(du -h "$OUTPUT" | cut -f1))"
