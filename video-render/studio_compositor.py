"""Broadcast-grade Virtual Studio Compositor for Banglar Voice (hq_studio profile).

Produces layered 1920x1080 (16:9) and 1080x1920 (9:16) studio frames with:
  - Deep navy virtual newsroom background with architectural depth, light pillars & glow
  - Crisp 16:9 LED newsroom monitor frame (transparent cutout for Lanczos-scaled B-roll)
  - Presenter asset (banglarvoice_anchor_studio.png) with studio lighting/contrast grade
    and soft rim light — safely falls back if ANCHOR_ASSET_PATH is missing
  - Sleek modern broadcast news desk overlay positioned to naturally cover standing hands
  - Zero-tofu Bengali + Latin typography via bundled NotoSansBengali-Bold/Regular + libraqm
  - Mandatory Banglar Voice branding, credit line, and synthetic/symbolic media disclosures
"""
import gc
import logging
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

import brand

log = logging.getLogger("studio_compositor")

# Broadcast palette
BG_TOP = (5, 11, 28)
BG_MID = (11, 23, 52)
BG_BOT = (6, 13, 34)
NAVY = (12, 21, 48)
NAVY_DARK = (5, 10, 26)
RED = (217, 33, 45)
RED_GLOW = (255, 58, 70)
GOLD = (212, 175, 55)
CYAN_ACCENT = (56, 189, 248)
WHITE = (255, 255, 255)
SLATE_LIGHT = (214, 224, 238)
SLATE_MID = (148, 163, 184)

# Monitor cutout geometry (exact 16:9 aspect ratios)
MON_16X9 = (56, 140, 1184, 666)   # x, y, w, h -> 1184x666 (16:9)
MON_9X16 = (48, 252, 984, 554)    # x, y, w, h -> 984x554 (16:9)

SYNTHETIC_NOTE = "AI কণ্ঠস্বর ও সম্পাদনা সহায়তা ব্যবহৃত"
SYMBOLIC_BADGE = "প্রতীকী ছবি"


def resolve_anchor_path(explicit_path=None):
    """Resolve ANCHOR_ASSET_PATH with safe repo-relative fallbacks."""
    here = Path(__file__).resolve().parent
    candidates = [
        (explicit_path or "").strip(),
        os.environ.get("ANCHOR_ASSET_PATH", "").strip(),
        str(here / "assets" / "banglarvoice_anchor_studio.png"),
        str(here / "banglarvoice_anchor_studio.png"),
        str(here.parent / "banglarvoice_anchor_studio.png"),
    ]
    for c in candidates:
        if c and os.path.isfile(c):
            return c
    return ""


def _vertical_gradient(w, h, top_rgb, mid_rgb, bot_rgb):
    col = Image.new("RGB", (1, h))
    mid_y = int(h * 0.52)
    pixels = []
    for y in range(h):
        if y <= mid_y:
            t = y / max(1, mid_y)
            c = tuple(int(top_rgb[i] + (mid_rgb[i] - top_rgb[i]) * t) for i in range(3))
        else:
            t = (y - mid_y) / max(1, h - 1 - mid_y)
            c = tuple(int(mid_rgb[i] + (bot_rgb[i] - mid_rgb[i]) * t) for i in range(3))
        pixels.append(c)
    col.putdata(pixels)
    return col.resize((w, h), Image.Resampling.BILINEAR)


def _draw_radial_glow(canvas, cx, cy, rx, ry, color_rgb, max_alpha=90):
    """Soft elliptical studio key-light / accent glow composited onto RGBA canvas."""
    glow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(glow)
    d.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), fill=color_rgb + (max_alpha,))
    blur_r = max(24, min(rx, ry) // 2)
    glow = glow.filter(ImageFilter.GaussianBlur(radius=blur_r))
    canvas.alpha_composite(glow)
    glow.close()


def _draw_studio_architecture(w, h, is_vertical=False):
    """Build a broadcast TV studio backdrop with architectural depth and lighting."""
    bg = _vertical_gradient(w, h, BG_TOP, BG_MID, BG_BOT).convert("RGBA")

    # Ambient studio glows
    if is_vertical:
        _draw_radial_glow(bg, w // 2, 1080, 460, 420, (34, 78, 152), max_alpha=95)
        _draw_radial_glow(bg, w // 2, 520, 520, 260, (25, 58, 120), max_alpha=70)
        _draw_radial_glow(bg, 140, 1220, 220, 280, RED, max_alpha=36)
        _draw_radial_glow(bg, w - 140, 1220, 220, 280, (56, 130, 220), max_alpha=38)
    else:
        _draw_radial_glow(bg, 1520, 430, 460, 430, (38, 86, 168), max_alpha=115)
        _draw_radial_glow(bg, 640, 470, 580, 340, (24, 54, 114), max_alpha=80)
        _draw_radial_glow(bg, 1820, 200, 260, 260, RED, max_alpha=40)
        _draw_radial_glow(bg, 1260, 820, 320, 180, GOLD, max_alpha=24)

    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)

    # Subtle perspective glass grid / wall paneling
    step_x = 120 if not is_vertical else 90
    for x in range(0, w + 1, step_x):
        d.line([(x, 0), (x, h)], fill=(120, 165, 235, 16), width=1)
    step_y = 90 if not is_vertical else 96
    for y in range(0, h + 1, step_y):
        d.line([(0, y), (w, y)], fill=(120, 165, 235, 13), width=1)

    # Vertical architectural light pillars behind the anchor area
    if is_vertical:
        pillars = [(92, 26), (176, 10), (w - 102, 26), (w - 186, 10)]
        for px, pw in pillars:
            d.rectangle((px, 190, px + pw, 1660), fill=(48, 96, 178, 34))
            d.line([(px + pw // 2, 210), (px + pw // 2, 1640)], fill=(120, 190, 255, 65), width=2)
        # Subtle red broadcast accent ribs
        d.rectangle((0, 176, w, 180), fill=RED + (190,))
        d.rectangle((140, 1030, w - 140, 1034), fill=GOLD + (70,))
    else:
        # Right studio wall vertical light bars framing the anchor
        for px, pw, col, alpha in [
            (1290, 10, CYAN_ACCENT, 85),
            (1322, 4, WHITE, 55),
            (1826, 4, WHITE, 55),
            (1848, 12, RED_GLOW, 95),
        ]:
            d.rectangle((px, 90, px + pw, 790), fill=col + (alpha,))
        # Subtle diagonal light sweep bands
        d.polygon([(1210, 0), (1460, 0), (1290, 820), (1100, 820)], fill=(255, 255, 255, 7))
        d.polygon([(1560, 0), (1710, 0), (1860, 820), (1710, 820)], fill=(56, 189, 248, 9))
        # Horizon LED accent line behind desk
        d.rectangle((0, 798, w, 802), fill=CYAN_ACCENT + (55,))

    # Subtle top-bottom vignette
    bg.alpha_composite(overlay)
    overlay.close()
    return bg


def _grade_and_prep_anchor(anchor_path, target_h):
    """Load transparent anchor PNG, crop tightly, resize with Lanczos, apply studio lighting grade."""
    with Image.open(anchor_path) as raw:
        im = raw.convert("RGBA")
    bbox = im.getbbox()
    if bbox:
        im = im.crop(bbox)
    scale = target_h / max(1, im.height)
    new_w = max(1, int(round(im.width * scale)))
    im = im.resize((new_w, int(target_h)), Image.Resampling.LANCZOS)

    # Separate alpha so enhancements don't corrupt transparency
    r, g, b, a = im.split()
    rgb = Image.merge("RGB", (r, g, b))
    # Subtle broadcast camera look: crisp contrast, slightly cooler studio balance
    rgb = ImageEnhance.Contrast(rgb).enhance(1.09)
    rgb = ImageEnhance.Sharpness(rgb).enhance(1.12)
    rgb = ImageEnhance.Color(rgb).enhance(0.96)
    rgb = ImageEnhance.Brightness(rgb).enhance(1.02)

    # Soft studio rim-light highlight along silhouette edge
    edge = a.filter(ImageFilter.FIND_EDGES).filter(ImageFilter.GaussianBlur(radius=3))
    rim = Image.new("RGB", rgb.size, (125, 195, 255))
    rim_mask = edge.point(lambda p: min(75, int(p * 0.55)))
    rgb.paste(rim, (0, 0), rim_mask)
    edge.close()
    rim.close()
    rim_mask.close()

    rr, gg, bb = rgb.split()
    graded = Image.merge("RGBA", (rr, gg, bb, a))
    rgb.close()
    im.close()
    return graded


def _anchor_drop_shadow(anchor_rgba, offset=(12, 16), blur=22, opacity=125):
    """Soft studio drop shadow derived from anchor alpha."""
    alpha = anchor_rgba.split()[3]
    sh_alpha = alpha.point(lambda p: int(p * opacity / 255))
    shadow = Image.new("RGBA", (anchor_rgba.width + abs(offset[0]) + blur * 2,
                                anchor_rgba.height + abs(offset[1]) + blur * 2), (0, 0, 0, 0))
    black = Image.new("RGBA", anchor_rgba.size, (2, 6, 18, 255))
    black.putalpha(sh_alpha)
    px = blur + max(0, offset[0])
    py = blur + max(0, offset[1])
    shadow.alpha_composite(black, (px, py))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=blur))
    black.close()
    sh_alpha.close()
    return shadow, (-blur + min(0, offset[0]), -blur + min(0, offset[1]))


def _draw_monitor_bezel(draw, rect, radius=16, is_live=True):
    """Draw sleek metallic LED newsroom monitor frame around transparent B-roll cutout."""
    x, y, w, h = rect
    # Soft outer shadow
    draw.rounded_rectangle((x - 10, y - 6, x + w + 12, y + h + 16), radius + 6, fill=(0, 0, 0, 115))
    # Brushed slate metallic outer bezel
    draw.rounded_rectangle((x - 8, y - 8, x + w + 8, y + h + 8), radius + 2,
                           fill=(20, 32, 58, 255), outline=(148, 175, 214, 195), width=2)
    # Gold/red broadcast edge trim
    draw.line([(x + 12, y - 8), (x + w - 12, y - 8)], fill=GOLD + (235,), width=3)
    draw.line([(x + 12, y + h + 8), (x + w - 12, y + h + 8)], fill=RED + (240,), width=3)
    # Punch transparent cutout hole for the B-roll video layer
    draw.rounded_rectangle((x, y, x + w, y + h), max(4, radius - 4), fill=(0, 0, 0, 0))
    # Crisp inner hairline border
    draw.rounded_rectangle((x - 1, y - 1, x + w + 1, y + h + 1), max(4, radius - 4),
                           outline=(255, 255, 255, 55), width=1)
    if is_live:
        # Subtle LIVE pill inside top-left corner of bezel edge
        pill_x, pill_y = x + 16, y + 16
        draw.rounded_rectangle((pill_x, pill_y, pill_x + 104, pill_y + 34), 6, fill=RED + (240,))
        draw.ellipse((pill_x + 12, pill_y + 10, pill_x + 26, pill_y + 24), fill=WHITE + (255,))
        draw.text((pill_x + 62, pill_y + 17), "LIVE", font=brand.latin_font(20), fill=WHITE + (255,), anchor="mm")


def _draw_broadcast_desk_16x9(canvas, desk_top_y=708):
    """Sleek modern broadcast desk on the right stage covering the anchor's standing hands."""
    w, h = canvas.size
    x0, x1 = 1140, w
    y_back = desk_top_y
    y_front = desk_top_y + 44
    y_bot = 842

    # 1. Soft cast shadow layer
    shadow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.polygon([(x0 - 20, y_back + 6), (x1, y_back + 6), (x1, y_bot + 16), (x0 - 20, y_bot + 16)],
               fill=(0, 0, 0, 120))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=6))
    canvas.alpha_composite(shadow)
    shadow.close()

    # 2. Strictly 100% opaque base desk structure (completely hides anchor arms/hands!)
    desk = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(desk)
    d.polygon([(x0 + 36, y_back), (x1, y_back), (x1, y_front), (x0, y_front)], fill=(18, 32, 64, 255))
    d.rectangle((x0, y_front + 2, x1, y_bot), fill=(8, 16, 38, 255))
    canvas.alpha_composite(desk)
    desk.close()

    # 3. Translucent specular sheen layer composited cleanly ON TOP of opaque desk
    sheen = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    hd = ImageDraw.Draw(sheen)
    hd.polygon([(x0 + 48, y_back + 4), (x1 - 24, y_back + 4), (x1 - 40, y_back + 20), (x0 + 26, y_back + 20)],
               fill=(135, 185, 255, 62))
    hd.polygon([(x0 + 90, y_front + 2), (x0 + 270, y_front + 2), (x0 + 185, y_bot), (x0 + 20, y_bot)],
               fill=(56, 120, 210, 38))
    hd.polygon([(x1 - 290, y_front + 2), (x1 - 120, y_front + 2), (x1 - 210, y_bot), (x1 - 360, y_bot)],
               fill=(56, 120, 210, 26))
    canvas.alpha_composite(sheen)
    sheen.close()

    # 4. Crisp solid accent trim & branding
    trim = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    td = ImageDraw.Draw(trim)
    td.rectangle((x0, y_front - 5, x1, y_front + 2), fill=GOLD + (255,))
    td.rectangle((x0, y_front + 10, x1, y_front + 16), fill=RED + (255,))
    td.rectangle((x0, y_bot - 6, x1, y_bot), fill=(48, 86, 148, 255))
    cx = (x0 + x1) // 2 + 12
    td.text((cx, y_front + 46), "BANGLAR VOICE", font=brand.latin_font(28), fill=WHITE + (255,), anchor="mm")
    td.rectangle((cx - 120, y_front + 64, cx + 120, y_front + 67), fill=GOLD + (255,))
    canvas.alpha_composite(trim)
    trim.close()


def _draw_broadcast_desk_9x16(canvas, desk_top_y=1296):
    """Sleek modern broadcast news desk for 9:16 vertical studio covering standing hands."""
    w, h = canvas.size
    y_front = desk_top_y + 42
    y_bot = 1486

    # 1. Strictly 100% opaque base desk structure (100% hides standing hands & cuffs!)
    desk = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(desk)
    d.polygon([(0, desk_top_y + 8), (w, desk_top_y + 8), (w, y_front), (0, y_front)], fill=(18, 34, 68, 255))
    d.rectangle((0, y_front + 3, w, y_bot), fill=(8, 16, 38, 255))
    canvas.alpha_composite(desk)
    desk.close()

    # 2. Translucent glass specular sheen composited cleanly ON TOP of opaque desk
    sheen = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    hd = ImageDraw.Draw(sheen)
    hd.polygon([(60, desk_top_y + 12), (w - 60, desk_top_y + 12), (w - 30, desk_top_y + 28), (30, desk_top_y + 28)],
               fill=(140, 195, 255, 62))
    hd.polygon([(140, y_front + 3), (380, y_front + 3), (260, y_bot), (50, y_bot)], fill=(56, 120, 210, 34))
    hd.polygon([(w - 320, y_front + 3), (w - 110, y_front + 3), (w - 20, y_bot), (w - 210, y_bot)],
               fill=(56, 120, 210, 28))
    canvas.alpha_composite(sheen)
    sheen.close()

    # 3. Crisp solid accent trim & zero-tofu branding (uses ASCII pipe, never missing bullet)
    trim = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    td = ImageDraw.Draw(trim)
    td.rectangle((0, y_front - 5, w, y_front + 3), fill=GOLD + (255,))
    td.rectangle((0, y_front + 10, w, y_front + 17), fill=RED + (255,))
    td.text((w // 2, y_front + 64), "BANGLAR VOICE  |  ২৪ নিউজ", font=brand.font(30), fill=WHITE + (255,), anchor="mm")
    canvas.alpha_composite(trim)
    trim.close()


def _fit_headline_lines(headline, max_width, start_size, min_size, max_lines):
    for size in range(start_size, min_size - 1, -2):
        f = brand.font(size)
        wrapped = brand._wrap(headline, f, max_width, max_lines=max_lines)
        if wrapped:
            return wrapped, f, size
    f = brand.font(min_size)
    return brand._wrap_truncate(headline, f, max_width, max_lines=max_lines), f, min_size


def _draw_top_brand_16x9(d, w, stamp, category_label, source_name, illustrative, is_breaking):
    # Subtle translucent top header strip
    d.rectangle((0, 0, w, 96), fill=(6, 12, 30, 195))
    d.rectangle((0, 0, w, 6), fill=RED + (255,))

    # Left masthead lockup
    d.text((56, 48), brand.MASTHEAD, font=brand.font(44), fill=WHITE + (255,), anchor="lm")
    bw = int(brand.font(26).getlength(brand.MASTHEAD_SUB)) + 34
    bx = 56 + int(brand.font(44).getlength(brand.MASTHEAD)) + 22
    d.rounded_rectangle((bx, 26, bx + bw, 72), 23, fill=RED + (255,))
    d.text((bx + bw // 2, 49), brand.MASTHEAD_SUB, font=brand.font(26), fill=WHITE + (255,), anchor="mm")

    # Category pill + optional BREAKING badge next to masthead
    cx = bx + bw + 26
    if is_breaking:
        d.rounded_rectangle((cx, 25, cx + 196, 73), 8, fill=RED + (255,), outline=WHITE + (240,), width=2)
        d.ellipse((cx + 16, 40, cx + 34, 58), fill=WHITE + (255,))
        d.text((cx + 114, 49), "BREAKING", font=brand.latin_font(26), fill=WHITE + (255,), anchor="mm")
        cx += 212
    if category_label:
        cf = brand.font(26)
        cw = int(cf.getlength(category_label)) + 34
        d.rounded_rectangle((cx, 25, cx + cw, 73), 8, fill=GOLD + (255,))
        d.text((cx + cw // 2, 49), category_label, font=cf, fill=NAVY + (255,), anchor="mm")

    # Right BDT timestamp + symbolic badge
    sf = brand.latin_font(23)
    d.rounded_rectangle((w - 392, 24, w - 48, 74), 8, fill=(0, 0, 0, 200), outline=GOLD + (165,), width=1)
    d.text((w - 220, 49), stamp, font=sf, fill=WHITE + (255,), anchor="mm")

    if illustrative:
        lf = brand.font(23)
        lw = int(lf.getlength(SYMBOLIC_BADGE)) + 28
        d.rounded_rectangle((56, 102, 56 + lw, 134), 6, fill=(11, 22, 48, 238), outline=WHITE + (185,), width=1)
        d.text((56 + lw // 2, 118), SYMBOLIC_BADGE, font=lf, fill=WHITE + (255,), anchor="mm")


def _draw_lower_third_16x9(d, w, headline, source_name):
    # Sleek modern lower-third panel (sits across y=832..986)
    d.rectangle((48, 836, w - 48, 982), fill=(255, 255, 255, 250))
    d.rectangle((48, 836, 68, 982), fill=RED + (255,))
    # Right dark metadata strip inside lower third
    d.rectangle((w - 432, 836, w - 48, 982), fill=NAVY + (255,))
    d.rectangle((w - 432, 836, w - 426, 982), fill=GOLD + (255,))

    # Headline (auto-sized up to 2 crisp Bengali lines)
    max_hl_w = w - 432 - 96 - 16
    lines, hf, size = _fit_headline_lines(headline, max_hl_w, start_size=48, min_size=32, max_lines=2)
    line_h = int(size * 1.32)
    block_h = len(lines) * line_h
    start_y = 836 + (982 - 836 - block_h) // 2 + line_h // 2
    for i, line in enumerate(lines):
        d.text((92, start_y + i * line_h), line, font=hf, fill=NAVY + (255,), anchor="lm")

    # Source + disclosure on right side of lower-third
    rx = w - 404
    if source_name:
        d.text((rx, 876), f"সূত্র: {source_name[:26]}", font=brand.font_regular(24), fill=SLATE_LIGHT + (255,), anchor="lm")
    d.text((rx, 916), brand.DOMAIN, font=brand.latin_font(22), fill=GOLD + (255,), anchor="lm")
    d.text((rx, 954), SYNTHETIC_NOTE, font=brand.font_regular(18), fill=SLATE_MID + (255,), anchor="lm")

    # Ticker bar base rail (y=994..1060)
    d.rectangle((0, 994, w, 1060), fill=NAVY_DARK + (255,))
    d.rectangle((0, 990, w, 994), fill=RED + (255,))
    # Bottom safe credit hairline
    d.rectangle((0, 1060, w, 1080), fill=(3, 7, 18, 255))
    d.text((w // 2, 1070), brand.CREDIT_LINE, font=brand.font_regular(14), fill=SLATE_MID + (235,), anchor="mm")


def build_studio_layers_16x9(
    out_bg,
    out_fg,
    headline,
    category_label="",
    source_name="",
    illustrative=False,
    is_breaking=False,
    anchor_path=None,
    now=None,
):
    """Create layered studio PNGs for 1920x1080 HQ Studio composition."""
    w, h = 1920, 1080
    now = now or datetime.now(timezone(timedelta(hours=6)))
    stamp = brand._bdt_stamp(now)

    # 1. Background layer (opaque)
    bg = _draw_studio_architecture(w, h, is_vertical=False)
    bg.convert("RGB").save(out_bg)
    bg.close()

    # 2. Foreground layer (transparent monitor cutout + presenter + desk + lower third)
    fg = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(fg)

    # Presenter drawn first on the right stage (behind desk!)
    resolved_anchor = resolve_anchor_path(anchor_path)
    if resolved_anchor:
        try:
            anchor_img = _grade_and_prep_anchor(resolved_anchor, target_h=815)
            # Center anchor horizontally over right stage (x=1545), head cleanly near y=112
            ax = 1545 - anchor_img.width // 2
            ay = 112
            sh, (sox, soy) = _anchor_drop_shadow(anchor_img, offset=(10, 14), blur=22, opacity=120)
            fg.alpha_composite(sh, (ax + sox, ay + soy))
            sh.close()
            fg.alpha_composite(anchor_img, (ax, ay))
            anchor_img.close()
        except Exception as e:
            log.warning("HQ anchor compositing fallback triggered: %s", e)
            resolved_anchor = ""
    if not resolved_anchor:
        log.warning("ANCHOR_ASSET_PATH missing; rendering studio fallback monogram card")
        d.rounded_rectangle((1330, 195, 1790, 680), 22, fill=NAVY + (235,), outline=GOLD + (200,), width=3)
        d.text((1560, 410), brand.MASTHEAD, font=brand.font(60), fill=WHITE + (255,), anchor="mm")
        d.rounded_rectangle((1445, 470, 1675, 530), 30, fill=RED + (255,))
        d.text((1560, 500), brand.MASTHEAD_SUB, font=brand.font(32), fill=WHITE + (255,), anchor="mm")

    # Modern broadcast desk overlaid in front of presenter -> covers standing hands cleanly!
    _draw_broadcast_desk_16x9(fg, desk_top_y=708)

    # Monitor bezel frame + transparent cutout for B-roll video
    d = ImageDraw.Draw(fg)
    _draw_monitor_bezel(d, MON_16X9, radius=14, is_live=True)

    # Top brand header & bottom lower-third graphic
    _draw_top_brand_16x9(d, w, stamp, category_label, source_name, illustrative, is_breaking)
    _draw_lower_third_16x9(d, w, headline, source_name)

    fg.save(out_fg)
    fg.close()
    gc.collect()
    return out_bg, out_fg, bool(resolved_anchor)


def build_studio_layers_9x16(
    out_bg,
    out_fg,
    headline,
    category_label="",
    source_name="",
    illustrative=False,
    is_breaking=False,
    anchor_path=None,
    now=None,
):
    """Create layered studio PNGs for 1080x1920 vertical HQ Studio composition."""
    w, h = 1080, 1920
    now = now or datetime.now(timezone(timedelta(hours=6)))
    stamp = brand._bdt_stamp(now)

    # 1. Background layer (opaque)
    bg = _draw_studio_architecture(w, h, is_vertical=True)
    bg.convert("RGB").save(out_bg)
    bg.close()

    # 2. Foreground layer
    fg = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(fg)

    # Presenter centered below the LED news screen (behind desk!)
    resolved_anchor = resolve_anchor_path(anchor_path)
    if resolved_anchor:
        try:
            anchor_img = _grade_and_prep_anchor(resolved_anchor, target_h=645)
            ax = w // 2 - anchor_img.width // 2
            ay = 830
            sh, (sox, soy) = _anchor_drop_shadow(anchor_img, offset=(8, 12), blur=20, opacity=120)
            fg.alpha_composite(sh, (ax + sox, ay + soy))
            sh.close()
            fg.alpha_composite(anchor_img, (ax, ay))
            anchor_img.close()
        except Exception as e:
            log.warning("HQ 9:16 anchor fallback triggered: %s", e)
            resolved_anchor = ""
    if not resolved_anchor:
        d.rounded_rectangle((220, 880, w - 220, 1280), 22, fill=NAVY + (235,), outline=GOLD + (200,), width=3)
        d.text((w // 2, 1055), brand.MASTHEAD, font=brand.font(60), fill=WHITE + (255,), anchor="mm")
        d.rounded_rectangle((w // 2 - 115, 1110, w // 2 + 115, 1170), 30, fill=RED + (255,))
        d.text((w // 2, 1140), brand.MASTHEAD_SUB, font=brand.font(32), fill=WHITE + (255,), anchor="mm")

    # Sleek modern desk in front of anchor -> naturally covers standing hands!
    _draw_broadcast_desk_9x16(fg, desk_top_y=1296)

    d = ImageDraw.Draw(fg)
    # Monitor bezel frame + transparent cutout
    _draw_monitor_bezel(d, MON_9X16, radius=16, is_live=True)

    # Top brand bar
    d.rectangle((0, 0, w, 176), fill=(6, 12, 30, 232))
    d.rectangle((0, 0, w, 8), fill=RED + (255,))
    d.text((48, 62), brand.MASTHEAD, font=brand.font(52), fill=WHITE + (255,), anchor="lm")
    d.rounded_rectangle((48, 106, 214, 152), 23, fill=RED + (255,))
    d.text((131, 129), brand.MASTHEAD_SUB, font=brand.font(28), fill=WHITE + (255,), anchor="mm")

    d.rounded_rectangle((w - 392, 42, w - 44, 96), 8, fill=(0, 0, 0, 200), outline=GOLD + (165,), width=1)
    d.text((w - 218, 69), stamp, font=brand.latin_font(23), fill=WHITE + (255,), anchor="mm")

    if illustrative:
        lf = brand.font(24)
        lw = int(lf.getlength(SYMBOLIC_BADGE)) + 30
        d.rounded_rectangle((w - 44 - lw, 108, w - 44, 152), 8, fill=(11, 22, 48, 240), outline=WHITE + (185,), width=2)
        d.text((w - 44 - lw // 2, 130), SYMBOLIC_BADGE, font=lf, fill=WHITE + (255,), anchor="mm")

    # Category / BREAKING chip row above monitor
    cx, cy = 48, 190
    if is_breaking:
        d.rounded_rectangle((cx, cy, cx + 216, cy + 48), 8, fill=RED + (255,), outline=WHITE + (240,), width=2)
        d.ellipse((cx + 16, cy + 15, cx + 34, cy + 33), fill=WHITE + (255,))
        d.text((cx + 124, cy + 24), "BREAKING", font=brand.latin_font(28), fill=WHITE + (255,), anchor="mm")
        cx += 232
    if category_label:
        cf = brand.font(28)
        cw = int(cf.getlength(category_label)) + 34
        d.rounded_rectangle((cx, cy, cx + cw, cy + 48), 8, fill=GOLD + (255,))
        d.text((cx + cw // 2, cy + 24), category_label, font=cf, fill=NAVY + (255,), anchor="mm")

    # Sleek lower-third headline card overlapping bottom edge of desk (y=1474..1696)
    d.rounded_rectangle((40, 1474, w - 40, 1696), 16, fill=(255, 255, 255, 250), outline=RED + (240,), width=4)
    d.rectangle((40, 1474, 62, 1696), fill=RED + (255,))
    lines, hf, size = _fit_headline_lines(headline, w - 148, start_size=46, min_size=30, max_lines=3)
    line_h = int(size * 1.36)
    block_h = len(lines) * line_h
    start_y = 1474 + (1696 - 1474 - block_h) // 2 + line_h // 2
    for i, line in enumerate(lines):
        d.text((w // 2 + 8, start_y + i * line_h), line, font=hf, fill=NAVY + (255,), anchor="mm")

    # Footer bar with source, domain, mandatory credit line & synthetic disclosure
    d.rectangle((0, 1712, w, h), fill=NAVY_DARK + (250,))
    d.rectangle((0, 1712, w, 1718), fill=GOLD + (255,))
    if source_name:
        d.text((w // 2, 1748), f"সূত্র: {source_name[:38]}", font=brand.font_regular(24), fill=SLATE_LIGHT + (255,), anchor="mm")
    d.text((w // 2, 1790), f"{brand.DOMAIN}  |  বিস্তারিত প্রথম কমেন্টে", font=brand.font(26), fill=WHITE + (255,), anchor="mm")
    cf_bot = brand.font_regular(20)
    credit_lines = brand._wrap_truncate(brand.CREDIT_LINE, cf_bot, w - 84, max_lines=2)
    for i, line in enumerate(credit_lines):
        d.text((w // 2, 1834 + i * 28), line, font=cf_bot, fill=SLATE_LIGHT + (235,), anchor="mm")
    d.text((w // 2, 1898), SYNTHETIC_NOTE, font=brand.font_regular(19), fill=SLATE_MID + (245,), anchor="mm")

    fg.save(out_fg)
    fg.close()
    gc.collect()
    return out_bg, out_fg, bool(resolved_anchor)
