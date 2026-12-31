"""Two-Act Broadcast Video Engine for Banglar Voice (hq_studio profile).

Act 1 (00:00 - ~00:07s):
  - Virtual studio composite with verified lead news photo inside LED screen
  - Subtle 1.00x -> 1.03x slow camera push-in (Lanczos scale)
  - Anchor voice (voice_role="anchor", authoritative newsreader tone)

Transition (~00:07s):
  - Crisp 0.35s broadcast wipe (xfade=transition=smoothleft:duration=0.35)

Act 2 (~00:07s - ~00:42s):
  - Studio anchor disappears completely: 100% full-screen verified B-roll scenes
  - Smooth Ken Burns 1.00x -> 1.06x pan/zoom + subtle film grain + vignette grading
  - Distinct reporter voice (voice_role="reporter") normalized to -14 LUFS via loudnorm
  - NYT-style burned-in Bengali editorial captions (#0B0F19 @ 82%, #F8FAFC text, max 2 lines)
  - Minimal top-left location/source bug + optional 'প্রতীকী ছবি' badge + final 3s disclosure
"""
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path

from PIL import Image, ImageChops, ImageStat

import brand
import studio_compositor

TRANSITION_SEC = 0.35


def _run(cmd, cwd=None, timeout=1800):
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout)
    if p.returncode:
        raise RuntimeError(f"{cmd[0]} failed: {p.stderr[-800:]}")
    return p.stdout, p.stderr


def ass_time(t):
    cs = int(round(max(0.0, t) * 100))
    return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


def split_editorial_chunks(text, max_words=6):
    """Chunk Bengali narration into crisp NYT-style 2-line max caption cards."""
    words = [w for w in (text or "").split() if w.strip()]
    if not words:
        return []
    return [" ".join(words[i:i + max_words]) for i in range(0, len(words), max_words)]


def write_nyt_editorial_ass(out_ass, segments, width, height, vertical=False):
    """Write NYT-style burned-in Bengali editorial captions:
    - Obsidian pill (#0B0F19 at 82% opacity -> ASS alpha &H2E0B0F19? note ASS is &HAABBGGRR)
    - Warm crisp white (#F8FAFC -> &H00FCFAF8)
    - Noto Sans Bengali Bold, max 2 short lines, safe margins (>=6% H, >=10% V on 9:16)."""
    clean = lambda s: (s or "").replace("\\N", "__ASSNL__").replace("{", "(").replace("}", ")").replace("\\", "/").replace("__ASSNL__", "\\N")
    # #0B0F19 in BGR is 19 0F 0B; 82% opaque => alpha = 255*(1-0.82)=46 = 0x2E
    bg_color = "&H2E190F0B"
    fg_color = "&H00FCFAF8"
    if vertical:
        fsz, margin_lr, margin_v, outline_pad = 46, 84, 290, 14
    else:
        fsz, margin_lr, margin_v, outline_pad = 44, 150, 132, 12

    lines = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {width}",
        f"PlayResY: {height}",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,"
        "Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,"
        "Alignment,MarginL,MarginR,MarginV,Encoding",
        f"Style: NYT,Noto Sans Bengali,{fsz},{fg_color},{fg_color},{bg_color},{bg_color},"
        f"-1,0,0,0,100,100,0,0,3,{outline_pad},0,2,{margin_lr},{margin_lr},{margin_v},1",
        "",
        "[Events]",
        "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text",
    ]
    for start, end, text in segments:
        if end <= start:
            continue
        wrapped = clean(text)
        lines.append(
            f"Dialogue: 1,{ass_time(start)},{ass_time(end)},NYT,,0,0,0,,{{\\fad(80,60)}}{wrapped}"
        )
    Path(out_ass).write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out_ass


def render_act1_video(studio_png, out_mp4, duration_sec, w, h, fps=30, preset="medium", crf="18"):
    """Render Act 1 studio composite with subtle 1.00x -> 1.03x smooth push-in (Lanczos)."""
    frames = max(1, int(round(duration_sec * fps)))
    # Smooth linear zoom from 1.00 to 1.03 anchored cleanly near center-upper frame
    # Using supersampled scale -> crop expression avoids zoompan integer jitter!
    zoom_w = int(w * 1.06) // 2 * 2
    zoom_h = int(h * 1.06) // 2 * 2
    vf = (
        f"scale={zoom_w}:{zoom_h}:flags=lanczos,"
        f"scale=w='iw*(1.0+0.03*min(1,t/{duration_sec:.3f}))':h='ih*(1.0+0.03*min(1,t/{duration_sec:.3f}))':eval=frame:flags=lanczos,"
        f"crop={w}:{h}:x='(iw-{w})/2':y='(ih-{h})*0.42',"
        f"fps={fps},format=yuv420p,setsar=1"
    )
    # Fallback-safe single-pass supersample crop if dynamic eval scale causes issues
    try:
        _run([
            "ffmpeg", "-y", "-v", "error",
            "-loop", "1", "-framerate", str(fps), "-i", str(studio_png),
            "-t", f"{duration_sec:.3f}",
            "-vf", vf,
            "-an", "-c:v", "libx264", "-preset", preset, "-crf", str(crf),
            "-profile:v", "high", "-level", "4.1", "-pix_fmt", "yuv420p",
            str(out_mp4),
        ])
    except Exception:
        # Ultra-reliable zoompan fallback
        z_expr = f"min(1.03,1+0.03*on/{frames})"
        vf_fb = (
            f"scale={w}:{h}:flags=lanczos,"
            f"zoompan=z='{z_expr}':x='iw/2-(iw/zoom/2)':y='(ih-ih/zoom)*0.40':d={frames}:s={w}x{h}:fps={fps},"
            f"format=yuv420p,setsar=1"
        )
        _run([
            "ffmpeg", "-y", "-v", "error",
            "-loop", "1", "-framerate", str(fps), "-i", str(studio_png),
            "-t", f"{duration_sec:.3f}",
            "-vf", vf_fb,
            "-an", "-c:v", "libx264", "-preset", preset, "-crf", str(crf),
            "-profile:v", "high", "-level", "4.1", "-pix_fmt", "yuv420p",
            str(out_mp4),
        ])
    return out_mp4


def render_act2_scene(src_path, out_mp4, duration_sec, w, h, scene_idx=0, fps=30, preset="medium", crf="18", is_video=False):
    """Render ONE full-screen Act 2 B-roll scene with smooth 1.00->1.06 Ken Burns pan/zoom,
    subtle film grain, and editorial vignette grading (NO studio anchor, NO sidebars!)."""
    big_w = int(w * 1.10) // 2 * 2
    big_h = int(h * 1.10) // 2 * 2
    dx = max(2, big_w - w)
    dy = max(2, big_h - h)
    # Alternate pan direction per scene for broadcast rhythm
    mode = scene_idx % 4
    if mode == 0:
        bx, by = f"({dx}*t/{duration_sec:.3f})", f"({dy}/2)"
    elif mode == 1:
        bx, by = f"({dx}*(1-t/{duration_sec:.3f}))", f"({dy}*t/{duration_sec:.3f})"
    elif mode == 2:
        bx, by = f"({dx}/2)", f"({dy}*(1-t/{duration_sec:.3f}))"
    else:
        bx, by = f"({dx}*t/{duration_sec:.3f})", f"({dy}*(1-t/{duration_sec:.3f}))"

    grade = "eq=contrast=1.06:saturation=1.05:brightness=-0.02,noise=alls=3:allf=t+u,vignette=angle=0.38"
    vf = (
        f"scale={big_w}:{big_h}:force_original_aspect_ratio=increase:flags=lanczos,"
        f"crop={w}:{h}:x='{bx}':y='{by}',"
        f"fps={fps},{grade},format=yuv420p,setsar=1"
    )
    inp = (["-stream_loop", "-1", "-i", str(src_path)] if is_video
           else ["-loop", "1", "-framerate", str(fps), "-i", str(src_path)])
    _run([
        "ffmpeg", "-y", "-v", "error", *inp,
        "-t", f"{duration_sec:.3f}",
        "-vf", vf, "-an",
        "-c:v", "libx264", "-preset", preset, "-crf", str(crf),
        "-profile:v", "high", "-level", "4.1", "-pix_fmt", "yuv420p",
        str(out_mp4),
    ])
    return out_mp4


def assemble_two_act_video(
    tmp_dir,
    act1_mp4,
    act1_audio,
    act1_dur,
    act2_scene_mp4s,
    act2_audio,
    act2_dur,
    caption_segments,
    out_mp4,
    w,
    h,
    location_label="ঢাকা | বাংলার ভয়েস",
    illustrative=False,
    vertical=False,
    fps=30,
    preset="medium",
    crf="18",
    audio_bitrate="192k",
):
    """Join Act 1 + 0.35s smoothleft xfade wipe + Act 2 full-screen B-roll + NYT captions
    + top-left bug + final 3s disclosure bar + -14 LUFS EBU R128 loudnorm."""
    tmp = Path(tmp_dir)
    # 1. Concat Act 2 scenes cleanly
    a2_list = tmp / f"a2_list_{'v' if vertical else 'h'}.txt"
    a2_list.write_text("".join(f"file '{Path(s).name}'\n" for s in act2_scene_mp4s), encoding="utf-8")
    act2_raw = tmp / f"act2_raw_{'v' if vertical else 'h'}.mp4"
    _run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", a2_list.name, "-c", "copy", act2_raw.name], cwd=tmp)

    # 2. Build Act 2 editorial overlays (bug + final 3s disclosure) & NYT ASS captions
    bug_png = tmp / f"act2_bug_{'v' if vertical else 'h'}.png"
    disc_png = tmp / f"act2_disc_{'v' if vertical else 'h'}.png"
    ass_path = tmp / f"act2_nyt_{'v' if vertical else 'h'}.ass"
    studio_compositor.build_act2_bug_png(bug_png, location_label=location_label, illustrative=illustrative, vertical=vertical)
    studio_compositor.build_act2_disclosure_png(disc_png, vertical=vertical)

    # Shift caption timestamps so they align strictly with Act 2 start (after transition offset)
    offset = max(0.0, act1_dur - TRANSITION_SEC)
    total_dur = offset + act2_dur
    disc_start = max(offset, total_dur - 3.0)
    shifted_caps = [(offset + s, min(total_dur - 0.1, offset + e), txt) for (s, e, txt) in caption_segments]
    write_nyt_editorial_ass(ass_path, shifted_caps, w, h, vertical=vertical)

    # 3. Single broadcast filtergraph: xfade wipe + bug + final 3s disclosure + NYT captions + loudnorm audio
    fade_delay_ms = int(round(offset * 1000))
    fc = (
        f"[0:v][1:v]xfade=transition=smoothleft:duration={TRANSITION_SEC:.2f}:offset={offset:.3f}[xv];"
        f"[xv][2:v]overlay=0:0:enable='gte(t,{offset:.3f})'[bv];"
        f"[bv][3:v]overlay=0:0:enable='gte(t,{disc_start:.3f})'[dv];"
        f"[dv]ass={ass_path.name},format=yuv420p[vout];"
        f"[4:a]aresample=48000,aformat=channel_layouts=stereo[a1];"
        f"[5:a]aresample=48000,aformat=channel_layouts=stereo,adelay={fade_delay_ms}|{fade_delay_ms}[a2];"
        f"[a1][a2]amix=inputs=2:duration=longest:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[aout]"
    )
    _run([
        "ffmpeg", "-y", "-v", "error",
        "-i", Path(act1_mp4).name,
        "-i", act2_raw.name,
        "-i", bug_png.name,
        "-i", disc_png.name,
        "-i", Path(act1_audio).name,
        "-i", Path(act2_audio).name,
        "-filter_complex", fc,
        "-map", "[vout]", "-map", "[aout]",
        "-c:v", "libx264", "-preset", preset, "-crf", str(crf),
        "-profile:v", "high", "-level", "4.1", "-r", str(fps), "-pix_fmt", "yuv420p",
        "-maxrate", "8M", "-bufsize", "16M",
        "-c:a", "aac", "-b:a", audio_bitrate, "-ar", "48000", "-ac", "2",
        "-t", f"{total_dur:.3f}", "-movflags", "+faststart", Path(out_mp4).name,
    ], cwd=tmp)
    return out_mp4, total_dur


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_broadcast_quality(
    mp4_path,
    expected_w,
    expected_h,
    expected_fps=30,
    min_dur=38.0,
    max_dur=48.0,
    act2_scene_count=0,
    asset_keys=(),
    recent_asset_keys=frozenset(),
    sample_times=(3.0, 15.0, 30.0),
    strict=True,
):
    """Automated Freshness & Visual/Audio Integrity Quality Gate before publishing."""
    mp4 = Path(mp4_path)
    errors = []
    warnings = []

    # 1. ffprobe stream & codec check
    out, _ = _run([
        "ffprobe", "-v", "error",
        "-show_entries", "stream=codec_type,codec_name,profile,pix_fmt,width,height,r_frame_rate,bit_rate:format=duration,size",
        "-of", "json", str(mp4),
    ])
    info = json.loads(out or "{}")
    streams = info.get("streams") or []
    vs = [s for s in streams if s.get("codec_type") == "video"]
    aus = [s for s in streams if s.get("codec_type") == "audio"]
    fmt = info.get("format") or {}
    dur = float(fmt.get("duration") or 0.0)
    size_bytes = int(fmt.get("size") or 0)

    vw = int(vs[0].get("width") or 0) if vs else 0
    vh = int(vs[0].get("height") or 0) if vs else 0
    vcodec = vs[0].get("codec_name") if vs else ""
    profile = vs[0].get("profile") if vs else ""
    pix_fmt = vs[0].get("pix_fmt") if vs else ""
    r_fps = vs[0].get("r_frame_rate", "0/1") if vs else "0/1"
    acodec = aus[0].get("codec_name") if aus else ""

    if not vs or (vw, vh) != (expected_w, expected_h):
        errors.append(f"Resolution mismatch: got {vw}x{vh}, expected {expected_w}x{expected_h}")
    if vcodec != "h264" or pix_fmt != "yuv420p":
        errors.append(f"Video codec/pix_fmt invalid: {vcodec}/{pix_fmt}")
    if profile and "High" not in profile:
        warnings.append(f"Expected H.264 High profile, got {profile}")
    if str(expected_fps) not in r_fps:
        errors.append(f"FPS mismatch: got {r_fps}, expected {expected_fps}/1")
    if not aus or acodec != "aac":
        errors.append(f"Audio stream missing or not AAC: {acodec}")
    if not (min_dur <= dur <= max_dur):
        errors.append(f"Duration {dur:.2f}s outside allowed [{min_dur:.1f}s, {max_dur:.1f}s]")

    # 2. Audio RMS / mean volume check via volumedetect
    _, vol_err = _run([
        "ffmpeg", "-v", "info", "-i", str(mp4), "-af", "volumedetect", "-f", "null", "-",
    ])
    m_mean = re.search(r"mean_volume:\s*([-\d.]+)\s*dB", vol_err)
    m_max = re.search(r"max_volume:\s*([-\d.]+)\s*dB", vol_err)
    mean_db = float(m_mean.group(1)) if m_mean else None
    max_db = float(m_max.group(1)) if m_max else None
    if mean_db is None:
        errors.append("volumedetect could not measure mean_volume")
    elif not (-20.0 <= mean_db <= -10.0):
        errors.append(f"Audio mean_volume {mean_db:.1f} dB outside [-20.0, -10.0] dB")

    # 3. Visual freshness & Act 1 vs Act 2 frame-diff check
    duplicates = [k for k in asset_keys if k and k in recent_asset_keys]
    if duplicates:
        errors.append(f"Reused media assets detected in last 50 videos: {duplicates[:5]}")
    if act2_scene_count < 2:
        errors.append(f"Act 2 requires >= 2 distinct visual scenes, got {act2_scene_count}")

    valid_ts = [t for t in sample_times if 0.2 < t < dur - 0.2]
    frame_diffs = {}
    if len(valid_ts) >= 2:
        extracted = []
        tmp_dir = mp4.parent
        for idx, ts in enumerate(valid_ts):
            fp = tmp_dir / f"_qgate_{mp4.stem}_{idx}.png"
            _run(["ffmpeg", "-y", "-v", "error", "-ss", f"{ts:.2f}", "-i", str(mp4), "-frames:v", "1", str(fp)])
            extracted.append((ts, fp))
        try:
            with Image.open(extracted[0][1]) as im1, Image.open(extracted[1][1]) as im2:
                diff = ImageChops.difference(im1.convert("RGB"), im2.convert("RGB"))
                stat = ImageStat.Stat(diff)
                mean_diff = round(sum(stat.mean) / 3.0, 2)
                frame_diffs[f"{extracted[0][0]:.1f}s_vs_{extracted[1][0]:.1f}s"] = mean_diff
                if mean_diff < 8.0:
                    errors.append(f"Stuck visual frame detected: Act 1 vs Act 2 mean diff={mean_diff} < 8.0")
            if len(extracted) >= 3:
                with Image.open(extracted[1][1]) as im2, Image.open(extracted[2][1]) as im3:
                    diff2 = ImageChops.difference(im2.convert("RGB"), im3.convert("RGB"))
                    stat2 = ImageStat.Stat(diff2)
                    frame_diffs[f"{extracted[1][0]:.1f}s_vs_{extracted[2][0]:.1f}s"] = round(sum(stat2.mean) / 3.0, 2)
        finally:
            for _, fp in extracted:
                fp.unlink(missing_ok=True)

    report = {
        "passed": len(errors) == 0,
        "file": str(mp4.name),
        "width": vw,
        "height": vh,
        "fps": r_fps,
        "vcodec": vcodec,
        "profile": profile,
        "pix_fmt": pix_fmt,
        "acodec": acodec,
        "duration_sec": round(dur, 2),
        "size_bytes": size_bytes,
        "audio_mean_db": mean_db,
        "audio_max_db": max_db,
        "act2_scene_count": act2_scene_count,
        "frame_diff_mean_abs": frame_diffs,
        "freshness_duplicates": duplicates,
        "errors": errors,
        "warnings": warnings,
    }
    if strict and errors:
        raise RuntimeError("verify_broadcast_quality FAILED: " + "; ".join(errors))
    return report
