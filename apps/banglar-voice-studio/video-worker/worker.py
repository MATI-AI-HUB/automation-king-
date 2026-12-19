#!/usr/bin/env python3
"""
Banglar Voice 24News — Industrial Non-Docker Python + FFmpeg Video Queue Worker.

4-Stage Folder Architecture (created automatically inside WORKER_BASE_DIR):
  input/       Drop matching <job_id>.mp3|.wav + <job_id>.jpg|.jpeg|.png|.webp
               (optional <job_id>.json metadata: {"title_bn": "...", "description_bn": "...", "tenant_id": "..."})
  processing/  Jobs currently being rendered (atomic move prevents double-processing)
  output/      Completed 1280x720 H.264 (+faststart) MP4 videos awaiting verified upload
  failed/      Failed job assets + <job_id>.error.txt (never crashes the worker loop)

Optional Real Cloud Uploads (pure stdlib, strictly skipped if env vars are unset):
  - Supabase Storage (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`)
  - YouTube Data API v3 OAuth2 (`YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN`)

Local .mp4 is deleted ONLY when a configured upload returns confirmed HTTP 200/201 success.
If no upload backend is configured, the completed .mp4 stays safely in output/.
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Optional

AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".aac"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}

STOP_REQUESTED = False


def _handle_stop_signal(signum: int, _frame: object) -> None:
    global STOP_REQUESTED
    STOP_REQUESTED = True
    logging.getLogger("bv_worker").info("Shutdown signal %s received; finishing current job.", signum)


def load_env_file(env_path: Path) -> None:
    """Loads simple KEY=VALUE lines from an optional .env file without overriding process env."""
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def setup_logging(log_file: Path) -> logging.Logger:
    logger = logging.getLogger("bv_worker")
    logger.setLevel(logging.INFO)
    logger.handlers.clear()
    formatter = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s")

    file_handler = RotatingFileHandler(
        log_file,
        maxBytes=5 * 1024 * 1024,
        backupCount=5,
        encoding="utf-8",
    )
    file_handler.setFormatter(formatter)
    logger.addHandler(file_handler)

    stream_handler = logging.StreamHandler(sys.stdout)
    stream_handler.setFormatter(formatter)
    logger.addHandler(stream_handler)
    return logger


def safe_stem(name: str) -> str:
    return "".join(ch if ch.isalnum() or ch in ("_", "-") else "_" for ch in name)[:80] or "job"


def wait_until_file_stable(file_path: Path, wait_sec: float = 1.0) -> bool:
    """Ensures a file copied into input/ is completely written before moving it."""
    if not file_path.exists():
        return False
    size_before = file_path.stat().st_size
    if size_before <= 0:
        return False
    time.sleep(wait_sec)
    if not file_path.exists():
        return False
    return file_path.stat().st_size == size_before


def discover_ready_job(input_dir: Path) -> Optional[tuple[str, Path, Path, Optional[Path]]]:
    """Finds the oldest audio file in input/ that has a matching image with the same stem."""
    audio_files = sorted(
        (p for p in input_dir.iterdir() if p.is_file() and p.suffix.lower() in AUDIO_EXTS),
        key=lambda p: p.stat().st_mtime,
    )
    for audio_path in audio_files:
        stem = audio_path.stem
        matching_image = next(
            (
                input_dir / f"{stem}{ext}"
                for ext in IMAGE_EXTS
                if (input_dir / f"{stem}{ext}").is_file()
            ),
            None,
        )
        if matching_image is None:
            continue
        meta_path = input_dir / f"{stem}.json"
        if not wait_until_file_stable(audio_path, 0.5):
            continue
        if not wait_until_file_stable(matching_image, 0.2):
            continue
        return (stem, audio_path, matching_image, meta_path if meta_path.is_file() else None)
    return None


def upload_to_supabase_storage(
    mp4_path: Path,
    tenant_id: str,
    job_id: str,
    logger: logging.Logger,
) -> Optional[str]:
    """Uploads rendered MP4 to Supabase Storage REST API. Returns public URL on success or None if skipped."""
    supabase_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    bucket = os.environ.get("SUPABASE_STORAGE_BUCKET", "banglar-voice-media").strip()

    if not supabase_url or not service_key:
        logger.info("Supabase Storage upload skipped (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set).")
        return None
    if not supabase_url.startswith("https://"):
        raise ValueError("SUPABASE_URL must use HTTPS.")

    object_key = f"media/{safe_stem(tenant_id)}/{safe_stem(job_id)}.mp4"
    encoded_bucket = urllib.parse.quote(bucket, safe="")
    encoded_key = "/".join(urllib.parse.quote(seg, safe="") for seg in object_key.split("/"))
    endpoint = f"{supabase_url}/storage/v1/object/{encoded_bucket}/{encoded_key}"

    data = mp4_path.read_bytes()
    req = urllib.request.Request(
        endpoint,
        data=data,
        method="POST",
        headers={
            "Authorization": f"Bearer {service_key}",
            "apikey": service_key,
            "Content-Type": "video/mp4",
            "x-upsert": "true",
        },
    )
    with urllib.request.urlopen(req, timeout=180) as resp:
        if resp.status not in (200, 201):
            raise RuntimeError(f"Supabase Storage returned HTTP {resp.status}")
    public_url = f"{supabase_url}/storage/v1/object/public/{encoded_bucket}/{object_key}"
    logger.info("Uploaded %s to Supabase Storage: %s", mp4_path.name, public_url)
    return public_url


def upload_to_youtube(
    mp4_path: Path,
    title_bn: str,
    description_bn: str,
    logger: logging.Logger,
) -> Optional[str]:
    """Uploads rendered MP4 via YouTube Data API v3 OAuth2 resumable upload. Returns video ID or None if skipped."""
    client_id = os.environ.get("YOUTUBE_CLIENT_ID", "").strip()
    client_secret = os.environ.get("YOUTUBE_CLIENT_SECRET", "").strip()
    refresh_token = os.environ.get("YOUTUBE_REFRESH_TOKEN", "").strip()
    privacy = os.environ.get("YOUTUBE_PRIVACY_STATUS", "public").strip().lower()
    if privacy not in ("public", "unlisted", "private"):
        privacy = "public"

    if not client_id or not client_secret or not refresh_token:
        logger.info("YouTube upload skipped (OAuth2 env vars not configured).")
        return None

    token_body = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "client_secret": client_secret,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        }
    ).encode("utf-8")
    token_req = urllib.request.Request(
        "https://oauth2.googleapis.com/token",
        data=token_body,
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    with urllib.request.urlopen(token_req, timeout=20) as resp:
        token_json = json.loads(resp.read().decode("utf-8"))
    access_token = token_json.get("access_token")
    if not access_token:
        raise RuntimeError("YouTube OAuth2 token response missing access_token.")

    file_size = mp4_path.stat().st_size
    init_payload = json.dumps(
        {
            "snippet": {
                "title": title_bn[:100],
                "description": description_bn[:4800],
                "categoryId": "25",
                "defaultLanguage": "bn",
                "defaultAudioLanguage": "bn",
            },
            "status": {
                "privacyStatus": privacy,
                "selfDeclaredMadeForKids": False,
            },
        }
    ).encode("utf-8")

    init_req = urllib.request.Request(
        "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
        data=init_payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Length": str(file_size),
            "X-Upload-Content-Type": "video/mp4",
        },
    )
    with urllib.request.urlopen(init_req, timeout=30) as resp:
        upload_url = resp.headers.get("Location")
    if not upload_url:
        raise RuntimeError("YouTube resumable upload init missing Location header.")

    video_bytes = mp4_path.read_bytes()
    put_req = urllib.request.Request(
        upload_url,
        data=video_bytes,
        method="PUT",
        headers={
            "Content-Type": "video/mp4",
            "Content-Length": str(len(video_bytes)),
        },
    )
    with urllib.request.urlopen(put_req, timeout=300) as resp:
        result = json.loads(resp.read().decode("utf-8"))
    video_id = result.get("id")
    if not video_id:
        raise RuntimeError("YouTube upload completed without returning a video ID.")
    logger.info("Uploaded %s to YouTube: https://www.youtube.com/watch?v=%s", mp4_path.name, video_id)
    return str(video_id)


def render_mp4(
    ffmpeg_bin: str,
    image_path: Path,
    audio_path: Path,
    output_path: Path,
    timeout_sec: int,
) -> None:
    """Renders 1280x720 H.264 yuv420p + AAC +faststart MP4 from image + audio."""
    cmd = [
        ffmpeg_bin,
        "-y",
        "-loop",
        "1",
        "-i",
        str(image_path),
        "-i",
        str(audio_path),
        "-vf",
        "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,format=yuv420p",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-tune",
        "stillimage",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-shortest",
        str(output_path),
    ]
    subprocess.run(cmd, check=True, timeout=timeout_sec, capture_output=True, text=True)


def move_to_failed(paths: list[Path], failed_dir: Path, stem: str, error_msg: str) -> None:
    for p in paths:
        if p.exists():
            shutil.move(str(p), str(failed_dir / p.name))
    (failed_dir / f"{stem}.error.txt").write_text(error_msg + "\n", encoding="utf-8")


def process_job(
    job: tuple[str, Path, Path, Optional[Path]],
    dirs: dict[str, Path],
    ffmpeg_bin: str,
    timeout_sec: int,
    logger: logging.Logger,
) -> None:
    raw_stem, src_audio, src_image, src_meta = job
    stem = safe_stem(raw_stem)
    logger.info("Picked up job '%s' (%s + %s)", stem, src_audio.name, src_image.name)

    proc_audio = dirs["processing"] / src_audio.name
    proc_image = dirs["processing"] / src_image.name
    proc_meta = (dirs["processing"] / src_meta.name) if src_meta else None
    moved_inputs: list[Path] = []

    try:
        shutil.move(str(src_audio), str(proc_audio))
        moved_inputs.append(proc_audio)
        shutil.move(str(src_image), str(proc_image))
        moved_inputs.append(proc_image)
        if src_meta and proc_meta:
            shutil.move(str(src_meta), str(proc_meta))
            moved_inputs.append(proc_meta)
    except OSError as exc:
        logger.warning("Skipping job '%s' due to move race: %s", stem, exc)
        return

    meta: dict[str, str] = {}
    if proc_meta and proc_meta.is_file():
        try:
            parsed = json.loads(proc_meta.read_text(encoding="utf-8"))
            if isinstance(parsed, dict):
                meta = {str(k): str(v) for k, v in parsed.items()}
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("Ignoring invalid metadata JSON for '%s': %s", stem, exc)

    tenant_id = meta.get("tenant_id", os.environ.get("DEFAULT_TENANT_ID", "banglarvoice-main"))
    title_bn = meta.get("title_bn", f"বাংলার ভয়েস সংবাদ বুলেটিন — {stem}")
    description_bn = meta.get("description_bn", title_bn)

    temp_output = dirs["processing"] / f"{stem}.mp4"
    final_output = dirs["output"] / f"{stem}.mp4"

    try:
        start_ts = time.monotonic()
        render_mp4(ffmpeg_bin, proc_image, proc_audio, temp_output, timeout_sec)
        if not temp_output.is_file() or temp_output.stat().st_size <= 0:
            raise RuntimeError("FFmpeg finished without creating a valid non-empty MP4.")

        shutil.move(str(temp_output), str(final_output))
        elapsed = time.monotonic() - start_ts
        size_mb = final_output.stat().st_size / (1024 * 1024)
        logger.info("Rendered %s (%.2f MB in %.1fs).", final_output.name, size_mb, elapsed)

        # Clean raw input assets immediately after confirmed MP4 creation.
        for p in moved_inputs:
            p.unlink(missing_ok=True)

        # Optional real uploads — delete local MP4 ONLY after verified upload success.
        uploaded_any = False
        storage_url = upload_to_supabase_storage(final_output, tenant_id, stem, logger)
        if storage_url:
            uploaded_any = True
        yt_id = upload_to_youtube(final_output, title_bn, description_bn, logger)
        if yt_id:
            uploaded_any = True

        delete_after_upload = os.environ.get("DELETE_LOCAL_AFTER_UPLOAD", "true").lower() == "true"
        if uploaded_any and delete_after_upload:
            final_output.unlink(missing_ok=True)
            logger.info("Deleted local %s after confirmed cloud upload.", final_output.name)
        else:
            logger.info("Retained completed MP4 at %s", final_output)

    except subprocess.TimeoutExpired:
        msg = f"FFmpeg render timed out after {timeout_sec}s for job '{stem}'."
        logger.error(msg)
        temp_output.unlink(missing_ok=True)
        move_to_failed(moved_inputs, dirs["failed"], stem, msg)
    except subprocess.CalledProcessError as exc:
        stderr_tail = (exc.stderr or "")[-600:]
        msg = f"FFmpeg exited {exc.returncode} for job '{stem}': {stderr_tail}"
        logger.error(msg)
        temp_output.unlink(missing_ok=True)
        move_to_failed(moved_inputs, dirs["failed"], stem, msg)
    except (OSError, RuntimeError, ValueError, urllib.error.URLError) as exc:
        msg = f"Worker error for job '{stem}': {exc}"
        logger.error(msg)
        if temp_output.exists():
            temp_output.unlink(missing_ok=True)
        move_to_failed(moved_inputs, dirs["failed"], stem, msg)


def main() -> int:
    script_dir = Path(__file__).resolve().parent
    load_env_file(script_dir / ".env")

    base_dir = Path(os.environ.get("WORKER_BASE_DIR", str(script_dir))).resolve()
    poll_sec = max(1, int(os.environ.get("POLL_INTERVAL_SEC", "5")))
    timeout_sec = max(30, int(os.environ.get("FFMPEG_TIMEOUT_SEC", "600")))
    ffmpeg_bin = os.environ.get("FFMPEG_BIN", "").strip() or shutil.which("ffmpeg") or ""

    dirs = {
        "input": base_dir / "input",
        "processing": base_dir / "processing",
        "output": base_dir / "output",
        "failed": base_dir / "failed",
    }
    for d in dirs.values():
        d.mkdir(parents=True, exist_ok=True)

    logger = setup_logging(base_dir / "render_pipeline.log")

    if not ffmpeg_bin:
        logger.error("FFmpeg binary not found. Install ffmpeg or set FFMPEG_BIN in .env.")
        return 1

    signal.signal(signal.SIGTERM, _handle_stop_signal)
    signal.signal(signal.SIGINT, _handle_stop_signal)

    logger.info("Banglar Voice Python FFmpeg worker started.")
    logger.info("Base dir: %s | FFmpeg: %s | Poll: %ss | Timeout: %ss", base_dir, ffmpeg_bin, poll_sec, timeout_sec)

    while not STOP_REQUESTED:
        job = discover_ready_job(dirs["input"])
        if job is not None:
            process_job(job, dirs, ffmpeg_bin, timeout_sec, logger)
        else:
            time.sleep(poll_sec)

    logger.info("Worker exited cleanly.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
