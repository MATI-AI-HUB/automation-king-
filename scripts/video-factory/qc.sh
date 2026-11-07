#!/usr/bin/env bash
set -euo pipefail
FILE="${1:?Usage: qc.sh output.mp4 [vertical|landscape]}"
FORMAT="${2:-vertical}"
[[ -s "$FILE" ]] || { echo "FAIL: file missing or empty" >&2; exit 1; }
case "$FORMAT" in vertical) EXPECTED_W=1080; EXPECTED_H=1920;; landscape) EXPECTED_W=1920; EXPECTED_H=1080;; *) echo "FAIL: unknown format: $FORMAT" >&2; exit 2;; esac
command -v ffprobe >/dev/null || { echo "ffprobe is required" >&2; exit 127; }
command -v ffmpeg >/dev/null || { echo "ffmpeg is required" >&2; exit 127; }

META="$(ffprobe -v error -show_entries format=duration,size:stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,sample_rate -of json "$FILE")"
python3 - "$EXPECTED_W" "$EXPECTED_H" "$META" <<'PY'
import json, sys
width, height, raw = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
data = json.loads(raw)
streams = data.get("streams", [])
videos = [s for s in streams if s.get("codec_type") == "video"]
audios = [s for s in streams if s.get("codec_type") == "audio"]
fmt = data.get("format", {})
errors = []
if len(videos) != 1: errors.append(f"expected exactly one video stream, got {len(videos)}")
if len(audios) != 1: errors.append(f"expected exactly one audio stream, got {len(audios)}")
video = videos[0] if videos else {}
audio = audios[0] if audios else {}
if video and video.get("codec_name") != "h264": errors.append("video codec must be h264")
if audio and audio.get("codec_name") != "aac": errors.append("audio codec must be aac")
if video and (video.get("width"), video.get("height")) != (width, height):
    errors.append(f"expected {width}x{height}, got {video.get('width')}x{video.get('height')}")
if video and video.get("pix_fmt") != "yuv420p": errors.append("pixel format must be yuv420p")
if video and video.get("r_frame_rate") != "30/1": errors.append(f"expected 30 fps, got {video.get('r_frame_rate')}")
if audio and audio.get("sample_rate") != "48000": errors.append("audio sample rate must be 48000 Hz")
duration = float(fmt.get("duration", 0) or 0)
size = int(fmt.get("size", 0) or 0)
if duration < 1: errors.append("duration must be at least 1 second")
if size <= 10000: errors.append("file is suspiciously small (<=10 KB)")
if errors:
    print("QC FAIL: " + "; ".join(errors), file=sys.stderr)
    sys.exit(1)
print(f"QC METADATA PASS: {width}x{height} H.264/AAC, 30fps, {duration:.1f}s, {size} bytes")
PY

# Full decode pass catches truncated/corrupt packets that ffprobe metadata alone misses.
ffmpeg -hide_banner -v error -xerror -i "$FILE" -map 0:v:0 -map 0:a:0 -f null -   || { echo "QC FAIL: full media decode failed" >&2; exit 1; }

# Diagnostic-only scans: genuine dark scenes and intentional pauses need editorial review.
ffmpeg -hide_banner -i "$FILE" -vf "blackdetect=d=1:pix_th=0.10" -an -f null - 2> "${FILE}.blackdetect.log" || true
ffmpeg -hide_banner -i "$FILE" -af "silencedetect=n=-45dB:d=2" -vn -f null - 2> "${FILE}.silence.log" || true
sha256sum "$FILE" | tee "${FILE}.sha256"
