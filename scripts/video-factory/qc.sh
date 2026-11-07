#!/usr/bin/env bash
set -euo pipefail
FILE="${1:?Usage: qc.sh output.mp4 [vertical|landscape]}"
FORMAT="${2:-vertical}"
[[ -s "$FILE" ]] || { echo "FAIL: file missing or empty" >&2; exit 1; }
command -v ffprobe >/dev/null || { echo "ffprobe is required" >&2; exit 127; }
command -v ffmpeg >/dev/null || { echo "ffmpeg is required" >&2; exit 127; }

META="$(ffprobe -v error -show_entries format=duration,size:stream=codec_type,codec_name,width,height -of json "$FILE")"
python3 - "$FORMAT" "$META" <<'PY'
import json, sys
mode, raw = sys.argv[1], sys.argv[2]
data = json.loads(raw)
streams = data.get("streams", [])
video = next((s for s in streams if s.get("codec_type") == "video"), None)
audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
fmt = data.get("format", {})
errors = []
if not video: errors.append("missing video stream")
if not audio: errors.append("missing audio stream")
if video and video.get("codec_name") != "h264": errors.append("video codec must be h264")
if audio and audio.get("codec_name") != "aac": errors.append("audio codec must be aac")
if video:
    expected = (1080, 1920) if mode == "vertical" else (1920, 1080)
    actual = (video.get("width"), video.get("height"))
    if actual != expected: errors.append(f"expected {expected[0]}x{expected[1]}, got {actual[0]}x{actual[1]}")
duration = float(fmt.get("duration", 0) or 0)
size = int(fmt.get("size", 0) or 0)
if duration < 1: errors.append("duration must be at least 1 second")
if size <= 10000: errors.append("file is suspiciously small (<=10 KB)")
if errors:
    print("QC FAIL: " + "; ".join(errors), file=sys.stderr)
    sys.exit(1)
print(f"QC PASS: {video['width']}x{video['height']} H.264/AAC, {duration:.1f}s, {size} bytes")
PY

# Diagnostic-only scans: keep logs for human review; do not reject genuine
# dark scenes or intentional pauses automatically.
ffmpeg -hide_banner -i "$FILE" -vf "blackdetect=d=1:pix_th=0.10" -an -f null - 2> "${FILE}.blackdetect.log" || true
ffmpeg -hide_banner -i "$FILE" -af "silencedetect=n=-45dB:d=2" -vn -f null - 2> "${FILE}.silence.log" || true
sha256sum "$FILE" | tee "${FILE}.sha256"
