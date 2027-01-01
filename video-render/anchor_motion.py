"""Animate the still presenter: voice-driven mouth, blinks, breathing and a gentle sway.

Writes tmp/set.mp4 (studio plate + moving presenter). Face coordinates belong to the
bundled 913x1188 PNG; any other asset still sways but keeps a closed mouth.
"""
import math
import random
import subprocess
from array import array

from PIL import Image, ImageChops, ImageDraw, ImageFilter

SIZE = (913, 1188)
MOUTH = (456, 296)          # centre of the lip line
EYES = ((417, 213), (496, 213))
LEVELS = 4


def mouth(img, level):
    """Drop the lower lip and chin, leaving a dark opening between the lips."""
    if not level:
        return img
    drop = level * 3
    cx, cy = MOUTH
    box = (cx - 50, cy, cx + 50, cy + 70)
    jaw = img.crop(box)
    moved = img.copy()
    moved.paste(jaw, (box[0], box[1] + drop))
    mask = Image.new("L", img.size)
    ImageDraw.Draw(mask).ellipse((cx - 40, cy - 12, cx + 40, cy + 62), fill=255)
    out = Image.composite(moved, img, mask.filter(ImageFilter.GaussianBlur(7)))
    hole = Image.new("RGBA", img.size)
    d = ImageDraw.Draw(hole)
    d.ellipse((cx - 23, cy - 2, cx + 23, cy + drop + 2), fill=(62, 22, 24, 255))
    if level > 1:
        d.chord((cx - 19, cy - 5, cx + 19, cy + 6), 0, 180, fill=(225, 213, 203, 255))
    out.alpha_composite(hole.filter(ImageFilter.GaussianBlur(1)))
    return out


def blink(img):
    out = img.copy()
    lids = Image.new("RGBA", img.size)
    d = ImageDraw.Draw(lids)
    for x, y in EYES:
        skin = img.getpixel((x, y - 13))[:3]
        d.ellipse((x - 19, y - 9, x + 19, y + 8), fill=skin + (255,))
        d.arc((x - 17, y - 10, x + 17, y + 5), 20, 160, fill=(70, 42, 32, 255), width=3)
    out.alpha_composite(lids.filter(ImageFilter.GaussianBlur(2)))
    return out


def light(a):
    alpha = a.getchannel("A")
    side = Image.linear_gradient("L").rotate(90).resize(a.size).point(lambda v: 255 - v * 70 // 255)
    down = Image.linear_gradient("L").resize(a.size).point(lambda v: 255 - v * 60 // 255)
    rgb = ImageChops.multiply(a.convert("RGB"), ImageChops.multiply(side, down).convert("RGB"))
    rim = ImageChops.subtract(alpha, ImageChops.offset(alpha, -7, 4)).filter(ImageFilter.GaussianBlur(2))
    rgb = Image.composite(Image.new("RGB", a.size, (120, 180, 255)), rgb, rim.point(lambda v: v * 3 // 5))
    rgb.putalpha(alpha)
    return rgb


def mouth_levels(tmp, frames, fps):
    """One mouth opening per video frame, from the loudness of voice.mp3."""
    rate = 16000
    pcm = array("h", subprocess.run(
        ["ffmpeg", "-v", "error", "-i", "voice.mp3", "-ac", "1", "-ar", str(rate), "-f", "s16le", "-"],
        cwd=tmp, capture_output=True, check=True, timeout=120).stdout)
    step = rate / fps
    loud = []
    for i in range(frames):
        chunk = pcm[int(i * step):int((i + 1) * step)]
        loud.append(math.sqrt(sum(v * v for v in chunk) / len(chunk)) if chunk else 0.0)
    peak = sorted(loud)[int(len(loud) * 0.95)] or 1.0
    levels, previous = [], 0.0
    for value in loud:
        target = max(0.0, min(1.0, (value / peak - 0.12) / 0.75))
        previous += (target - previous) * 0.65
        levels.append(round(previous * (LEVELS - 1)))
    return levels


def render(tmp, path, cfg, frames, fps, run):
    w, h = cfg["size"]
    plate = Image.open(tmp / "plate.png").convert("RGB")
    poses, levels = {}, [0] * frames
    if path:
        with Image.open(path) as src:
            base = src.convert("RGBA")
        face = base.size == SIZE
        scale = cfg["anchor_h"] / base.height
        size = (round(base.width * scale), cfg["anchor_h"])
        if face:
            levels = mouth_levels(tmp, frames, fps)
        for level in range(LEVELS if face else 1):
            opened = mouth(base, level) if face else base
            for shut in (False, True) if face else (False,):
                poses[level, shut] = light((blink(opened) if shut else opened).resize(size, Image.LANCZOS))

    rng = random.Random(7)
    blinks, at = set(), int(fps * 1.5)
    while at < frames:
        blinks.update(range(at, at + 4))
        at += int(fps * rng.uniform(2.5, 5.0))

    proc = subprocess.Popen(
        ["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}",
         "-r", str(fps), "-i", "-", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12",
         "-pix_fmt", "yuv444p", "set.mp4"], cwd=tmp, stdin=subprocess.PIPE)
    try:
        for i in range(frames):
            frame = plate.copy()
            if poses:
                t = i / fps
                level = levels[i]
                pose = poses[level, i in blinks and (level, True) in poses]
                angle = 0.55 * math.sin(2 * math.pi * t / 7.3) + 0.25 * math.sin(2 * math.pi * t / 3.1)
                dx = 4 * math.sin(2 * math.pi * t / 9.0)
                dy = 3 * math.sin(2 * math.pi * t / 3.8) + level * 0.7
                moved = pose.rotate(angle, Image.BILINEAR, center=(pose.width / 2, pose.height), translate=(dx, dy))
                frame.paste(moved, (cfg["anchor_cx"] - pose.width // 2, cfg["anchor_y"]), moved)
            proc.stdin.write(frame.tobytes())
    finally:
        proc.stdin.close()
        if proc.wait(timeout=600):
            raise RuntimeError("anchor animation encode failed")
