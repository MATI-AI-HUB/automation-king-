"""HQ studio profile (GitHub Actions only): 1080p30 anchor + desk composite in 16:9 and 9:16.

  python hq_studio.py --once           publish the due slot (same DB/publish flow as app.py)
  python hq_studio.py --sample OUTDIR  render both formats from a sample article, no DB, no upload
"""
import json
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FONTS = ROOT / "scripts" / "pipeline" / "fonts"
os.environ["BV_FONT"] = str(FONTS / "NotoSansBengali-Bold.ttf")

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps  # noqa: E402

import app  # noqa: E402
import brand  # noqa: E402

FPS = 30
SLOTS = ("08:00", "12:00", "18:00", "20:00", "22:00")  # BDT
PRESET = os.environ.get("HQ_PRESET", "medium")
CRF = os.environ.get("HQ_CRF", "18")
DISCLOSURE = "AI উপস্থাপক | কৃত্রিম কণ্ঠ"
RED, NAVY, WHITE, GOLD = brand.RED, brand.NAVY, brand.WHITE, brand.GOLD

LAYOUT = {
    False: dict(size=(1920, 1080), anchor_h=1010, anchor_cx=520, anchor_y=80, desk=770,
                panel=(980, 170, 1840, 690), pill=(60, 790), head=(60, 852, 1860, 944),
                cap_y=978, tick=1014, wave=(1340, 708, 500, 54)),
    True: dict(size=(1080, 1920), anchor_h=940, anchor_cx=540, anchor_y=722, desk=1310,
               panel=(60, 190, 1020, 700), pill=(40, 1322), head=(40, 1386, 1040, 1546),
               cap_y=1620, tick=1694, wave=(340, 1262, 400, 42)),
}


def x264():
    return ["-c:v", "libx264", "-preset", PRESET, "-crf", CRF, "-profile:v", "high",
            "-pix_fmt", "yuv420p", "-r", str(FPS)]


def anchor_path():
    """ANCHOR_ASSET_PATH -> bundled PNG -> None (render continues without a presenter)."""
    for p in (os.environ.get("ANCHOR_ASSET_PATH", "").strip(),
              str(ROOT / "assets" / "anchor" / "banglarvoice_anchor_studio.png")):
        if not p:
            continue
        try:
            with Image.open(p) as im:
                im.verify()
            return Path(p)
        except Exception as e:
            app.log("anchor asset unusable:", p, str(e)[:100])
    return None


def gradient(size, top, bottom):
    mask = Image.linear_gradient("L").resize(size)
    return Image.composite(Image.new("RGB", size, bottom), Image.new("RGB", size, top), mask)


def studio_plate(vertical):
    """Background set plus the lit anchor, as one still so both move together."""
    cfg = LAYOUT[vertical]
    w, h = cfg["size"]
    img = gradient((w, h), (9, 20, 52), (3, 6, 18)).convert("RGBA")
    glow = Image.new("RGBA", (w, h))
    d = ImageDraw.Draw(glow)
    cx = cfg["anchor_cx"]
    d.ellipse((cx - 480, cfg["anchor_y"] - 180, cx + 480, cfg["anchor_y"] + 780), fill=(45, 110, 220, 150))
    d.ellipse((w - 520, -200, w + 200, 520), fill=(190, 30, 50, 80))
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(160)))
    wall = Image.new("RGBA", (w, h))
    d = ImageDraw.Draw(wall)
    for x in range(30, w, 190):
        d.rectangle((x, 0, x + 110, cfg["desk"]), fill=(90, 140, 230, 18))
        d.line((x, 0, x, cfg["desk"]), fill=(130, 180, 255, 70), width=3)
    for y in range(120, cfg["desk"], 150):
        d.line((0, y, w, y), fill=(130, 180, 255, 28), width=2)
    img.alpha_composite(wall.filter(ImageFilter.GaussianBlur(3)))

    path = anchor_path()
    if path:
        with Image.open(path) as src:
            a = src.convert("RGBA")
        scale = cfg["anchor_h"] / a.height
        a = a.resize((round(a.width * scale), cfg["anchor_h"]), Image.LANCZOS)
        alpha = a.getchannel("A")
        # key light from the left, falloff to the right and downwards
        side = Image.linear_gradient("L").rotate(90).resize(a.size).point(lambda v: 255 - v * 70 // 255)
        down = Image.linear_gradient("L").resize(a.size).point(lambda v: 255 - v * 60 // 255)
        rgb = ImageChops.multiply(a.convert("RGB"), ImageChops.multiply(side, down).convert("RGB"))
        rim = ImageChops.subtract(alpha, ImageChops.offset(alpha, -7, 4)).filter(ImageFilter.GaussianBlur(2))
        rgb = Image.composite(Image.new("RGB", a.size, (120, 180, 255)), rgb, rim.point(lambda v: v * 3 // 5))
        rgb.putalpha(alpha)
        x, y = cx - a.width // 2, cfg["anchor_y"]
        shadow = Image.new("RGBA", (w, h))
        shadow.paste((0, 0, 0, 170), (x + 30, y + 20), alpha)
        img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(28)))
        img.alpha_composite(rgb, (x, y))
    return img.convert("RGB")


def fit(d, text, width, size, minimum=30):
    while size > minimum and brand.font(size).getlength(text) > width:
        size -= 2
    words = text.split()
    while len(words) > 1 and brand.font(size).getlength(" ".join(words) + " …") > width:
        words.pop()
    short = " ".join(words)
    return (short if short == " ".join(text.split()) else short + " …"), brand.font(size)


def wrap(text, f, width, lines):
    out = [""]
    for word in text.split():
        trial = (out[-1] + " " + word).strip()
        if f.getlength(trial) <= width or not out[-1]:
            out[-1] = trial
        elif len(out) < lines:
            out.append(word)
        else:
            out[-1] += " …"
            break
    return out


def desk_and_graphics(article, vertical):
    """Static foreground: desk (hides the hands), lower third, bug, disclosure, ticker bed."""
    cfg = LAYOUT[vertical]
    w, h = cfg["size"]
    headline, category, source, _ = app.graphics_text(article)
    img = Image.new("RGBA", (w, h))
    d = ImageDraw.Draw(img)
    top = cfg["desk"]
    img.paste(gradient((w, h - top), (24, 38, 78), (4, 7, 18)), (0, top))
    d.rectangle((0, top, w, top + 10), fill=(225, 232, 245))
    d.rectangle((0, top + 10, w, top + 16), fill=RED)

    px, py = cfg["pill"]
    label = ("ব্রেকিং | " if article.get("is_breaking") else "") + category
    pw = int(brand.font(34).getlength(label)) + 56
    d.rounded_rectangle((px, py, px + pw, py + 58), 8, fill=(158, 12, 36))
    d.text((px + 28, py + 29), label, font=brand.font(34), fill=WHITE, anchor="lm")

    x0, y0, x1, y1 = cfg["head"]
    d.rectangle((x0, y0, x1, y1), fill=(255, 255, 255))
    d.rectangle((x0, y0, x0 + 14, y1), fill=(158, 12, 36))
    if vertical:
        f = brand.font(50)
        lines = wrap(headline, f, x1 - x0 - 70, 2)
        mid = (y0 + y1) // 2 - (len(lines) - 1) * 35
        for i, line in enumerate(lines):
            d.text((x0 + 44, mid + i * 70), line, font=f, fill=NAVY, anchor="lm")
    else:
        text, f = fit(d, headline, x1 - x0 - 80, 56, 40)
        d.text((x0 + 44, (y0 + y1) // 2), text, font=f, fill=NAVY, anchor="lm")

    # bug + disclosure
    bx, by = (w - 40, 70) if vertical else (w - 50, 38)
    f = brand.latin_font(40)
    bw = int(f.getlength("BANGLAR VOICE")) + 110
    d.rounded_rectangle((bx - bw, by, bx, by + 70), 10, fill=NAVY + (235,), outline=GOLD, width=2)
    d.text((bx - bw + 24, by + 35), "BANGLAR VOICE", font=f, fill=WHITE, anchor="lm")
    d.rounded_rectangle((bx - 72, by + 18, bx - 16, by + 52), 6, fill=RED)
    d.text((bx - 44, by + 35), "HD", font=brand.latin_font(22), fill=WHITE, anchor="mm")
    f = brand.font(26)
    dw = int(f.getlength(DISCLOSURE)) + 36
    dx, dy = (40, 82) if vertical else (50, 44)
    d.rounded_rectangle((dx, dy, dx + dw, dy + 46), 23, fill=(0, 0, 0, 175))
    d.text((dx + 18, dy + 23), DISCLOSURE, font=f, fill=WHITE, anchor="lm")
    if source:
        text = "সূত্র: " + source
        tw = int(f.getlength(text)) + 32
        d.rectangle((x1 - tw, py + 8, x1, py + 56), fill=NAVY)
        d.text((x1 - tw + 16, py + 32), text, font=f, fill=WHITE, anchor="lm")
    d.rectangle((0, cfg["tick"], w, cfg["tick"] + 66), fill=(8, 12, 30))
    return img


def photo_panel(photo, vertical, out):
    x0, y0, x1, y1 = LAYOUT[vertical]["panel"]
    size = (x1 - x0, y1 - y0)
    img = Image.new("RGB", size, NAVY)
    with Image.open(photo["path"]) as src:
        src = ImageOps.exif_transpose(src).convert("RGB")
        back = ImageOps.fit(src, size, Image.LANCZOS).filter(ImageFilter.GaussianBlur(30))
        img.paste(Image.blend(back, img, 0.45))
        front = ImageOps.contain(src, size, Image.LANCZOS)
        img.paste(front, ((size[0] - front.width) // 2, (size[1] - front.height) // 2))
    d = ImageDraw.Draw(img)
    d.rectangle((0, 0, size[0] - 1, size[1] - 1), outline=WHITE, width=5)
    if photo["symbolic"]:
        f = brand.font(30)
        tw = int(f.getlength("প্রতীকী ছবি")) + 36
        d.rectangle((5, size[1] - 57, 5 + tw, size[1] - 5), fill=(158, 12, 36))
        d.text((23, size[1] - 31), "প্রতীকী ছবি", font=f, fill=WHITE, anchor="lm")
    img.save(out)


def latin_runs(text):
    """libass: Noto Sans Bengali has no Latin glyphs, so tag Latin runs explicitly."""
    text = text.replace("{", "(").replace("}", ")").replace("\\", "/")
    return brand.LATIN.sub(lambda m: "{\\fnNoto Sans}" + m[0] + "{\\fnNoto Sans Bengali}", text)


def write_captions(tmp, vertical):
    cfg = LAYOUT[vertical]
    w, h = cfg["size"]
    size, per = (50, 5) if vertical else (42, 9)
    lines = [
        "[Script Info]", "ScriptType: v4.00+", f"PlayResX: {w}", f"PlayResY: {h}", "WrapStyle: 0", "",
        "[V4+ Styles]",
        "Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,"
        "Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,"
        "MarginR,MarginV,Encoding",
        f"Style: Cap,Noto Sans Bengali,{size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,"
        "100,100,0,0,1,3,1,5,40,40,0,1", "",
        "[Events]", "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text",
    ]
    for start, end, text in app.srt_cues((tmp / "voice.srt").read_text(encoding="utf-8")):
        words = text.split()
        if not words:
            continue
        step = (end - start) / len(words)
        for i in range(0, len(words), per):
            chunk = words[i:i + per]
            lines.append(
                f"Dialogue: 1,{app.ass_time(start + i * step)},{app.ass_time(start + (i + len(chunk)) * step)},"
                f"Cap,,0,0,0,,{{\\pos({w // 2},{cfg['cap_y']})}}{latin_runs(' '.join(chunk))}")
    name = "cap_v.ass" if vertical else "cap_h.ass"
    (tmp / name).write_text("\n".join(lines) + "\n", encoding="utf-8")
    return name


def render(tmp, article, total, photos, vertical, out):
    cfg = LAYOUT[vertical]
    w, h = cfg["size"]
    studio_plate(vertical).save(tmp / "plate.png")
    desk_and_graphics(article, vertical).save(tmp / "front.png")
    brand.ticker_strip(tmp / "ticker.png", height=66, text=app.graphics_text(article)[3])
    caps = write_captions(tmp, vertical)
    frames = int(total * FPS) + 1
    wx, wy, ww, wh = cfg["wave"]
    still = lambda n: ["-loop", "1", "-framerate", str(FPS), "-i", n]
    inputs = [*still("plate.png"), *still("front.png"), *still("ticker.png"), "-i", "voice.mp3"]
    # smooth sub-pixel push-in 1.00 -> 1.04 on the set and anchor
    inx = f"{w}/2*(1-1/(1+0.04*in/{frames}))"
    iny = f"{h}/2*(1-1/(1+0.04*in/{frames}))"
    chain = [
        f"[0:v]format=yuv444p,perspective=x0='{inx}':y0='{iny}':x1='W-{inx}':y1='{iny}':"
        f"x2='{inx}':y2='H-{iny}':x3='W-{inx}':y3='H-{iny}':sense=source:eval=frame:interpolation=cubic[bg]",
    ]
    last = "[bg]"
    px, py = cfg["panel"][:2]
    # photos take turns in the panel, leaving the first 3 s on the anchor alone
    span = (total - 4) / max(1, len(photos))
    for i, photo in enumerate(photos):
        photo_panel(photo, vertical, tmp / f"panel{i}.png")
        idx = 4 + i
        inputs += still(f"panel{i}.png")
        a, b = 3 + i * span, 3 + (i + 1) * span
        chain.append(f"[{idx}:v]format=rgba,fade=t=in:st={a:.2f}:d=0.4:alpha=1[p{i}]")
        chain.append(f"{last}[p{i}]overlay={px}:{py}:enable='between(t,{a:.2f},{b:.2f})'[s{i}]")
        last = f"[s{i}]"
    chain += [
        f"[3:a]apad,asplit[aout][wa]",
        f"[wa]volume=2.5,showwaves=s={ww}x{wh}:mode=cline:rate={FPS}:colors=0x6FB6FF:scale=sqrt,format=rgba,"
        f"colorkey=black:0.05:0.1[wave]",
        f"{last}[1:v]overlay=0:0[f1]",
        f"[f1][wave]overlay={wx}:{wy}[f2]",
        f"[f2][2:v]overlay=x='W-mod(t*170,W+w)':y={cfg['tick']}[f3]",
    ]
    label_w = 190
    chain += [
        f"color=c=0xD9212D:s={label_w}x66:r={FPS}[lab]",
        f"[f3][lab]overlay=0:{cfg['tick']}:shortest=0[f4]",
        f"[f4]drawtext=fontfile={os.environ['BV_FONT']}:text='সর্বশেষ':fontsize=34:fontcolor=white:"
        f"x=({label_w}-tw)/2:y={cfg['tick']}+(66-th)/2:text_shaping=1,"
        f"ass={caps}:fontsdir={FONTS}:shaping=complex[v]",
    ]
    app.run(
        ["ffmpeg", "-y", "-v", "error", "-sws_flags", "lanczos", *inputs,
         "-filter_complex", ";".join(chain), "-map", "[v]", "-map", "[aout]", "-t", f"{total:.3f}",
         *x264(), "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", out],
        cwd=tmp, timeout=1500)


def finish(tmp, body, voice, vertical, out):
    """Append the outro, then two-pass loudness normalise the whole programme to -14 LUFS."""
    tag = "v" if vertical else "h"
    d = tmp / "outro"
    d.mkdir(exist_ok=True)
    if not (d / "voice.mp3").exists():
        app.speak(brand.OUTRO_TTS, voice, d)
    secs = max(5.0, min(6.0, app.duration(d / "voice.mp3")))
    brand.outro_card(tmp / f"outro_{tag}.png", vertical=vertical)
    app.run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-framerate", str(FPS), "-i", f"outro_{tag}.png",
             "-i", str(d / "voice.mp3"), "-af", "apad", "-t", f"{secs:.3f}", *x264(),
             "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", f"outro_{tag}.mp4"], cwd=tmp)
    (tmp / f"list_{tag}.txt").write_text(f"file '{body}'\nfile 'outro_{tag}.mp4'\n")
    joined = f"joined_{tag}.mp4"
    app.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", f"list_{tag}.txt",
             "-c", "copy", joined], cwd=tmp)
    target = "loudnorm=I=-14:TP=-1.5:LRA=11"
    p = app.subprocess.run(["ffmpeg", "-hide_banner", "-i", joined, "-vn", "-af", target + ":print_format=json",
                            "-f", "null", "-"], cwd=tmp, capture_output=True, text=True, timeout=300)
    m = json.loads(re.findall(r"\{[^{}]*\}", p.stderr)[-1])
    measured = (f":measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
                f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true")
    app.run(["ffmpeg", "-y", "-v", "error", "-i", joined, "-c:v", "copy", "-af", target + measured,
             "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", out], cwd=tmp)
    (tmp / joined).unlink()
    return app.duration(tmp / out)


def collect_photos(article, keywords, tmp):
    """Up to 3 stills: the rights-verified article photo, then licensed symbolic images."""
    used, _ = app.recent_used_media(days=7)
    found = []
    feat = article.get("featured_image")
    if article.get("image_rights_verified") and feat and app.is_safe_public_https(feat):
        found.append({"url": feat, "key": app.normalize_media_key(feat), "symbolic": False,
                      "credit": f"Source photo ({article.get('source_name') or 'Banglar Voice'})"})
    try:
        for c in app.find_commons_candidates(keywords, article.get("category_key"), used, want=3):
            found.append({**c, "symbolic": True})
    except Exception as e:
        app.log("photo search failed:", str(e)[:150])
    photos = []
    for i, c in enumerate(found):
        if len(photos) == 3:
            break
        path = tmp / f"photo{i}.img"
        try:
            app.download_stream_to(c["url"], path, app.MAX_IMG_BYTES)
            with Image.open(path) as im:
                im.verify()
            photos.append({**c, "path": path})
        except Exception as e:
            app.log("photo skipped:", str(e)[:120])
    return photos


STATE = {}


def build_dual_format(article, script, keywords, voice, tmp, on_render=lambda: None):
    total = app.voice_to_length(script, voice, tmp) + 0.35
    if total > 55:
        raise RuntimeError(f"voiceover too long: {total:.1f}s")
    on_render()
    photos = collect_photos(article, keywords, tmp)
    STATE["photos"] = photos
    render(tmp, article, total, photos, False, "body_16x9.mp4")
    final = finish(tmp, "body_16x9.mp4", voice, False, "out_16x9.mp4")
    credits = [p["credit"] for p in photos if p.get("credit")]
    return (total, final, credits, [p["key"] for p in photos if p.get("key")], [],
            any(p["symbolic"] for p in photos))


def build_vertical(tmp, article, total, stock, voice):
    render(tmp, article, total, STATE.get("photos", []), True, "body_9x16.mp4")
    return finish(tmp, "body_9x16.mp4", voice, True, "out_9x16.mp4")


def sample(outdir):
    """Offline-safe visual test. Real TTS is used when reachable, otherwise a placeholder tone."""
    outdir = Path(outdir).resolve()
    outdir.mkdir(parents=True, exist_ok=True)
    article = {
        "title_bn": "পদ্মা সেতুতে যান চলাচল ও টোল আদায়ে নতুন ডিজিটাল ব্যবস্থা চালু",
        "content_bn": "এটি পরীক্ষামূলক নমুনা সংবাদ। স্বয়ংক্রিয় টোল ব্যবস্থায় যানজট কমবে বলে আশা করা হচ্ছে।",
        "category_key": "national", "source_name": "নমুনা (TEST)", "is_breaking": True,
    }
    script = ("এটি একটি পরীক্ষামূলক নমুনা সংবাদ। পদ্মা সেতুতে নতুন ডিজিটাল টোল ব্যবস্থার প্রদর্শনী করা হচ্ছে। "
              "যুক্তবর্ণ পরীক্ষা: ক্ষ, জ্ঞ, ঞ্চ, ষ্ট্র, ন্ধ, র্য। "
              "বিস্তারিত দেখুন banglarvoice24news.com ঠিকানায়। "
              "প্রযুক্তি, অর্থনীতি, শিক্ষা ও স্বাস্থ্য বিষয়ক সর্বশেষ খবর জানতে আমাদের সঙ্গেই থাকুন।")
    real_speak = app.speak

    def speak(text, voice, tmp, rate=0):
        try:
            return real_speak(text, voice, tmp, rate)
        except Exception:
            secs = 5.5 if text == brand.OUTRO_TTS else 36.5
            app.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i",
                     f"anoisesrc=color=pink:amplitude=0.3:duration={secs}", "-af",
                     "bandpass=f=500:w=700,tremolo=f=4:d=0.9", str(tmp / "voice.mp3")])
            app._proportional_srt(text, secs, tmp / "voice.srt")
            app.log("SAMPLE: TTS unavailable, placeholder audio used")
            return secs

    app.speak = speak
    only = os.environ.get("HQ_FORMAT", "both")
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d)
        total = app.voice_to_length(script, app.VOICES[0], tmp) + 0.35
        art = tmp / "sample.png"
        plate = gradient((1200, 750), (70, 140, 200), (20, 60, 70))
        ImageDraw.Draw(plate).text((600, 375), "নমুনা ছবি", font=brand.font(110), fill=WHITE, anchor="mm")
        plate.save(art)
        STATE["photos"] = [{"path": art, "symbolic": True}]
        for vertical, name in ((False, "16x9"), (True, "9x16")):
            if only not in ("both", name):
                continue
            render(tmp, article, total, STATE["photos"], vertical, f"body_{name}.mp4")
            secs = finish(tmp, f"body_{name}.mp4", app.VOICES[0], vertical, f"out_{name}.mp4")
            shutil.copy2(tmp / f"out_{name}.mp4", outdir / f"sample_{name}.mp4")
            app.log(f"sample {name}: {secs:.1f}s")


def main():
    if "--sample" in sys.argv:
        return sample(sys.argv[sys.argv.index("--sample") + 1])
    if "--once" not in sys.argv:
        raise SystemExit(__doc__)
    if app.env("RENDER"):
        raise SystemExit("hq_studio refuses to run on Render")
    if anchor_path() is None:
        app.log("WARNING: no anchor asset, publishing without presenter")
    app.FPS, app.SLOTS = FPS, SLOTS
    app.build_dual_format, app.build_pass2_9x16 = build_dual_format, build_vertical
    full_free_slot = app.free_slot
    app.free_slot = lambda today: (s if (s := full_free_slot(today)) and s <= len(SLOTS) else None)
    sys.exit(app.run_once())


if __name__ == "__main__":
    main()
