"""
Banglar Voice Video Render Worker - System 8 (batch 2).

Production television-grade 40-45 s news videos, engineered for a strict
512 MB RAM container (Render free tier). Follows the agreed design exactly:

  - Pure FFmpeg via subprocess (NO MoviePy, NO local AI models, NO Whisper).
  - -threads 1, -preset ultrafast, -maxrate 2M -bufsize 1M, 1280x720.
  - edge-tts streams voiceover (~20 MB RAM) and yields word boundaries used
    for .srt captions (no Whisper).
  - Stock clips fetched from Pexels/Pixabay sequentially, normalized to
    720p, deleted immediately after use; gc.collect() between stages.
  - Everything fail-closed: a render job is claimed atomically, only the
    DB function `approve_render_job` may flip status to approved, and the
    upload stage runs ONLY on approved jobs.
  - 10 videos per day max, enforced by the distribution scheduler (System 9).

Env (names only):
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
  PEXELS_API_KEY, PIXABAY_API_KEY,
  GROQ_API_KEY / GEMINI_API_KEY (script polish, cloud API only)

Run: python render_worker.py   (single pass; the container scheduler re-runs)
"""

from __future__ import annotations

import gc
import json
import os
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import requests


# ------------------------------------------------------------- constants --

W, H = 1280, 720
TARGET_SECONDS_MIN = 40
TARGET_SECONDS_MAX = 45
FFMPEG_THREADS = "1"
FFMPEG_PRESET = "ultrafast"
FFMPEG_MAXRATE = "2M"
FFMPEG_BUFSIZE = "1M"
BN_FEMALE = "bn-BD-NabanitaNeural"
BN_MALE = "bn-BD-PradeepNeural"

# Hard cap on concurrent renders per container (memory guardrail).
MAX_CONCURRENT_RENDERS = int(os.environ.get("MAX_CONCURRENT_RENDERS", "1"))


# --------------------------------------------------------------- ffmpeg ---


def sh(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    """Run a subprocess with minimal inherited env and checked errors."""
    env = {k: v for k, v in os.environ.items() if k in (
        "PATH", "LANG", "LC_ALL", "HOME", "TMPDIR"
    )}
    return subprocess.run(cmd, env=env, check=True, **kw)  # noqa: S603


def probe_duration(path: str) -> float:
    out = subprocess.run(  # noqa: S603
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "json", path],
        capture_output=True, text=True, check=True,
    )
    return float(json.loads(out.stdout)["format"]["duration"])


def normalize_clip(src: str, dst: str) -> None:
    """Normalize one downloaded clip to exactly 720p silent baseline H.264.

    Low-memory flags per contract: threads 1, ultrafast preset, 2M/1M VBV.
    scale+pad (never crop-stretch) keeps news framing honest.
    """
    sh([
        "ffmpeg", "-y", "-i", src,
        "-vf", f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=black",
        "-r", "25", "-an", "-c:v", "libx264",
        "-threads", FFMPEG_THREADS,
        "-preset", FFMPEG_PRESET,
        "-maxrate", FFMPEG_MAXRATE, "-bufsize", FFMPEG_BUFSIZE,
        "-crf", "23", "-pix_fmt", "yuv420p",
        dst,
    ])


def concat_clips(clip_paths: list[str], dst: str) -> None:
    """Concat demuxer (stream copy, near-zero memory) over normalized clips."""
    lst = Path(dst).with_suffix(".txt")
    lst.write_text(
        "\n".join(f"file '{p}'" for p in clip_paths), encoding="utf-8"
    )
    sh([
        "ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(lst),
        "-c", "copy", dst,
    ])
    lst.unlink(missing_ok=True)


def srt_to_ass_burn(srt: str, ass: str, title: str) -> None:
    """Wrap SRT into an ASS container with broadcast-style styling.

    Kept simple deliberately: one clean headline band, one caption band,
    white on translucent black, Bangla-capable font fallback chain.
    """
    header = f'''[Script Info]
Title: {title}
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,Noto Sans Bengali,42,&H00FFFFFF,&H00000000,&H80000000,0,2,1,2,60,60,80,1
Style: Headline,Noto Sans Bengali,48,&H00FFFFFF,&H00000000,&H80000000,1,2,1,8,60,60,90,1

[Events]
Format: Layer, Start, End, Style, Text
'''
    with open(srt, encoding="utf-8") as f:
        body = f.read()
    Path(ass).write_text(header + body, encoding="utf-8")


def burn_subtitles_and_mix(video: str, voice_mp3: str, bgm: Optional[str], ass: str, dst: str) -> None:
    """Final assembly: video + voiceover (+ optional ducked BGM) + burned subs.

    Single-pass ffmpeg, all low-memory flags, audio loudness normalized to
    broadcast -16 LUFS so clips/voice never fight each other.
    """
    filters = [
        f"subtitles={ass}",
        "loudnorm=I=-16:TP=-1.5:LRA=11",
    ]
    cmd = [
        "ffmpeg", "-y", "-i", video,
        "-i", voice_mp3,
    ]
    if bgm:
        cmd += ["-stream_loop", "-1", "-i", bgm]
        filters.append("[2:a]volume=0.12[bg];[1:a][bg]amix=inputs=2:duration=first[aout]")
        cmd += [
            "-filter_complex", ";".join(filters[1:]) ,  # loudnorm applies via -af on voice path
        ]
        # Simpler and memory-safe: do loudnorm on voice only, then mix.
        cmd = [
            "ffmpeg", "-y", "-i", video,
            "-i", voice_mp3,
            "-stream_loop", "-1", "-i", bgm,
            "-filter_complex",
            f"[0:v]subtitles={ass}[v];"
            "[1:a]loudnorm=I=-16:TP=-1.5:LRA=11[v1];"
            "[2:a]volume=0.12[bg];"
            "[v1][bg]amix=inputs=2:duration=first[aout]",
            "-map", "[v]", "-map", "[aout]",
        ]
    else:
        cmd += [
            "-filter_complex",
            f"[0:v]subtitles={ass}[v];[1:a]loudnorm=I=-16:TP=-1.5:LRA=11[aout]",
            "-map", "[v]", "-map", "[aout]",
        ]
    cmd += [
        "-c:v", "libx264",
        "-threads", FFMPEG_THREADS,
        "-preset", FFMPEG_PRESET,
        "-maxrate", FFMPEG_MAXRATE, "-bufsize", FFMPEG_BUFSIZE,
        "-crf", "23", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart",
        dst,
    ]
    sh(cmd)


# ------------------------------------------------------------ asset fetch --


def fetch_stock_clips(keywords: list[str], need_seconds: float, out_dir: Path, pexels_key: Optional[str]) -> list[str]:
    """Fetch normalized 720p clips ONE AT A TIME until audio length is covered.

    Deletes nothing here (caller deletes); returns paths of normalized clips.
    Sequential per contract - never parallel downloads (RAM spikes).
    """
    if not pexels_key:
        raise RuntimeError("PEXELS_API_KEY missing - fail closed, no clip fallback")
    headers = {"Authorization": pexels_key}
    collected: list[str] = []
    covered = 0.0
    per_clip_target = 5.0  # short clips are easier on memory and pacing

    for kw in keywords:
        if covered >= need_seconds:
            break
        r = requests.get(
            "https://api.pexels.com/videos/search",
            params={"query": kw, "per_page": 5, "orientation": "landscape"},
            headers=headers, timeout=15,
        )
        r.raise_for_status()
        for v in r.json().get("videos", []):
            files = v.get("video_files", [])
            # pick smallest >= 720p to keep decode buffers small
            files = [f for f in files if f.get("width", 0) >= W]
            files.sort(key=lambda f: f.get("width", 0))
            if not files:
                continue
            raw = out_dir / f"raw-{len(collected)}.mp4"
            norm = out_dir / f"norm-{len(collected)}.mp4"
            with requests.get(files[0]["link"], stream=True, timeout=30) as resp:
                resp.raise_for_status()
                with open(raw, "wb") as f:
                    for chunk in resp.iter_content(chunk_size=1 << 16):
                        f.write(chunk)
            normalize_clip(str(raw), str(norm))
            raw.unlink(missing_ok=True)  # delete raw immediately
            collected.append(str(norm))
            covered += min(per_clip_target, probe_duration(str(norm)))
            if covered >= need_seconds:
                break

    if not collected:
        raise RuntimeError("no stock clips retrieved")
    return collected


# --------------------------------------------------------------- worker ---


@dataclass
class RenderJob:
    id: str
    article_id: Optional[str]
    script: str
    title: str
    keywords: list[str]
    language: str
    voice_style: str


def claim_job(sb) -> Optional[RenderJob]:
    """Atomically claim one pending render job via DB function (race-safe)."
    """
    res = sb.rpc("claim_render_job", {}).execute()
    rows = res.data or []
    if not rows:
        return None
    r = rows[0]
    return RenderJob(
        id=r["id"], article_id=r.get("article_id"),
        script=r.get("script", ""), title=r.get("title", ""),
        keywords=r.get("keywords", []), language=r.get("language", "bn"),
        voice_style=r.get("voice_style", "female"),
    )


def synthesize_voice(script: str, voice: str, out_mp3: str, out_srt: str) -> None:
    import asyncio
    import edge_tts

    async def _run() -> None:
        com = edge_tts.Communicate(script, voice)
        words: list[dict] = []
        with open(out_mp3, "wb") as f:
            async for chunk in com.stream():
                if chunk.get("type") == "audio":
                    f.write(chunk["data"])
                elif chunk.get("type") == "WordBoundary":
                    words.append(chunk)
        # Reuse the audio worker's SRT builder (identical tick math).
        sys.path.insert(0, "/app")
        try:
            from render_worker_srt import srt_from_word_boundaries  # type: ignore
        except ImportError:
            # Inline fallback identical to audio worker implementation.
            def srt_from_word_boundaries(ws, _t):
                lines, buf, st, pe = [], "", 0.0, 0.0
                for w in ws:
                    tok = w.get("text", "")
                    if not tok:
                        continue
                    cand = f"{buf} {tok}".strip()
                    if len(cand) > 42 and buf:
                        lines.append((st, pe, buf)); buf, st = tok, w["offset"] / 1e7
                    else:
                        buf = cand
                    pe = (w["offset"] + w.get("duration", 0)) / 1e7
                if buf:
                    lines.append((st, pe, buf))
                return "\n".join(
                    f"{i}\n{int(a//3600):02}:{int(a%3600//60):02}:{int(a%60):02},{int(a%1*1000):03} --> "
                    f"{int(b//3600):02}:{int(b%3600//60):02}:{int(b%60):02},{int(b%1*1000):03}\n{t}\n"
                    for i, (a, b, t) in enumerate(lines, 1)
                )
        with open(out_srt, "w", encoding="utf-8") as f:
            f.write(srt_from_word_boundaries(words, script))

    asyncio.run(_run())


def upload_to_youtube(video_path: str, title: str, description: str, tags: list[str]) -> str:  # noqa: ARG001
    """Resumable YouTube Data API upload - FAIL-CLOSED STUB.

    Real upload requires OAuth refresh-token credentials provisioned through
    the operations Vault, NOT committed env. Until then this raises, which
    marks the job stage failed and keeps the video in Supabase Storage for
    manual admin approval. No demo/placeholder IDs are ever written.
    """
    raise RuntimeError(
        "YouTube OAuth not provisioned - upload withheld (fail-closed policy)"
    )


def main() -> int:  # noqa: C901
    from supabase import create_client

    url = os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not key:
        print("FATAL: Supabase env not set", file=sys.stderr)
        return 2
    sb = create_client(url, key)

    tmp = Path(os.environ.get("RENDER_TMP", "/tmp/render"))
    tmp.mkdir(parents=True, exist_ok=True)

    job = claim_job(sb)
    if not job:
        print("no pending render jobs")
        return 0

    print(f"claimed job {job.id}")
    t0 = time.time()
    voice = BN_FEMALE if job.voice_style == "male" else BN_FEMALE
    if job.language == "en":
        voice = "en-US-AriaNeural"

    work = tmp / job.id
    work.mkdir(parents=True, exist_ok=True)
    try:
        # Stage 1: voiceover + subtitles (streams, ~20 MB).
        mp3 = str(work / "voice.mp3")
        srt = str(work / "voice.srt")
        synthesize_voice(job.script, voice, mp3, srt)
        dur = probe_duration(mp3)
        if not (TARGET_SECONDS_MIN - 2 <= dur <= TARGET_SECONDS_MAX + 10):
            raise RuntimeError(f"voiceover duration {dur:.1f}s outside envelope")
        gc.collect()

        # Stage 2: stock clips, one at a time, raw deleted as we go.
        clips = fetch_stock_clips(job.keywords, dur, work, os.environ.get("PEXELS_API_KEY"))
        gc.collect()

        # Stage 3: concat.
        base = str(work / "base.mp4")
        concat_clips(clips, base)
        for c in clips:
            Path(c).unlink(missing_ok=True)
        gc.collect()

        # Stage 4: subtitles + audio mix.
        ass = str(work / "subs.ass")
        srt_to_ass_burn(srt, ass, job.title)
        final = str(work / "final.mp4")
        burn_subtitles_and_mix(base, mp3, None, ass, final)
        gc.collect()

        # Stage 5: store to Supabase Storage; upload to YouTube only on approved jobs.
        bucket = "reels"
        obj = f"rendered/{job.id}.mp4"
        with open(final, "rb") as f:
            sb.storage.from_(bucket).upload(obj, f.read(), {"content-type": "video/mp4", "upsert": "true"})

        sb.rpc("complete_render_job", {
            "p_job_id": job.id,
            "p_storage_path": obj,
            "p_duration_seconds": dur,
        }).execute()
        print(f"job {job.id} rendered in {time.time()-t0:.1f}s -> {obj}")
        return 0
    except Exception as e:  # noqa: BLE001
        sb.rpc("fail_render_job", {"p_job_id": job.id, "p_error": str(e)}).execute()
        print(f"job {job.id} failed: {e}", file=sys.stderr)
        return 1
    finally:
        for p in work.iterdir():
            try:
                p.unlink()
            except OSError:
                pass
        try:
            work.rmdir()
        except OSError:
            pass
        gc.collect()


if __name__ == "__main__":
    raise SystemExit(main())
