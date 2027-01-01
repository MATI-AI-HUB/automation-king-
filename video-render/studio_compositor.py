"""Two-Act Broadcast Studio & NYT Editorial Overlay Compositor for Banglar Voice.

Strict visual discipline (NYT Social Video + Jamuna/Somoy TV standard):
  - Palette: Obsidian (#0B0F19), Editorial Slate (#111827), Crisp White (#F8FAFC),
             Broadcast Crimson (#DC2626).
  - Act 1 (00:00-00:07s): Virtual newsroom studio set with primary verified news visual
    inside the LED monitor (blurred/graded edge-fill + crisp foreground), anchor framed
    behind a 100% opaque obsidian broadcast desk covering standing hands, and max 3 graphic
    layers (zero duplicate headline/ticker clutter).
  - Act 2 (00:07s-end): Studio anchor disappears completely. Full-screen reportage overlays
    are restrained to (1) minimal top-left location/source bug, (2) optional 'প্রতীকী ছবি'
    badge on symbolic stock imagery, and (3) subtle final 3-second mandatory disclosure bar.
  - Safe margins: >= 6% horizontal, >= 10% top/bottom on 9:16 Reels/Shorts.
  - Zero-tofu Bengali + Latin shaping via bundled NotoSansBengali-Bold/Regular + libraqm.
"""
import gc
import logging
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps

import brand

log = logging.getLogger("studio_compositor")

# Strict NYT + Jamuna/Somoy TV color palette
OBSIDIAN = (11, 15, 25)       # #0B0F19
SLATE = (17, 24, 39)          # #111827
CRISP_WHITE = (248, 250, 252) # #F8FAFC
CRIMSON = (220, 38, 38)       # #DC2626
MUTED_LIGHT = (203, 213, 225)
MUTED_MID = (148, 163, 184)

# Monitor cutout geometry (exact 16:9 ratios inside safe margins)
MON_16X9 = (116, 168, 1088, 612)  # >= 6% left margin (115px)
MON_9X16 = (72, 260, 936, 526)    # >= 6% side margin (65px), >= 10% top (192px)

SYMBOLIC_BADGE = "প্রতীকী ছবি"
DEFAULT_LOCATION = "ঢাকা | বাংলার ভয়েস"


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
    mid_y = int(h * 0.50)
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


def _draw_radial_glow(canvas, cx, cy, rx, ry, color_rgb, max_alpha=85):
    glow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(glow)
    d.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), fill=color_rgb + (max_alpha,))
    blur_r = max(24, min(rx, ry) // 2)
    glow = glow.filter(ImageFilter.GaussianBlur(radius=blur_r))
    canvas.alpha_composite(glow)
    glow.close()


def _draw_studio_backdrop(w, h, is_vertical=False):
    """Restrained, high-contrast obsidian-slate broadcast studio backdrop."""
    bg = _vertical_gradient(w, h, (8, 12, 20), SLATE, OBSIDIAN).convert("RGBA")
    if is_vertical:
        _draw_radial_glow(bg, w // 2, 1080, 420, 380, (30, 58, 108), max_alpha=85)
        _draw_radial_glow(bg, 120, 1200, 180, 260, CRIMSON, max_alpha=28)
    else:
        _draw_radial_glow(bg, 1480, 420, 440, 400, (34, 62, 118), max_alpha=95)
        _draw_radial_glow(bg, 1780, 240, 220, 240, CRIMSON, max_alpha=32)

    grid = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grid)
    step = 120 if not is_vertical else 96
    for x in range(0, w + 1, step):
        gd.line([(x, 0), (x, h)], fill=(148, 163, 184, 14), width=1)
    for y in range(0, h + 1, step):
        gd.line([(0, y), (w, y)], fill=(148, 163, 184, 11), width=1)

    # Subtle architectural vertical light accents framing the anchor stage
    if is_vertical:
        for px in (72, w - 76):
            gd.rectangle((px, 210, px + 4, 1500), fill=(248, 250, 252, 28))
    else:
        gd.rectangle((1248, 140, 1252, 780), fill=(248, 250, 252, 30))
        gd.rectangle((1796, 140, 1802, 780), fill=CRIMSON + (120,))
    bg.alpha_composite(grid)
    grid.close()
    return bg


def _grade_and_prep_anchor(anchor_path, target_h):
    """Load transparent anchor PNG, Lanczos scale, studio lighting/contrast grade + subtle rim."""
    with Image.open(anchor_path) as raw:
        im = raw.convert("RGBA")
    bbox = im.getbbox()
    if bbox:
        im = im.crop(bbox)
    # Trim standing wrists/hands cleanly (keep top 84% waist-up portrait)
    im = im.crop((0, 0, im.width, int(im.height * 0.84)))
    scale = target_h / max(1, im.height)
    new_w = max(1, int(round(im.width * scale)))
    im = im.resize((new_w, int(target_h)), Image.Resampling.LANCZOS)

    r, g, b, a = im.split()
    rgb = Image.merge("RGB", (r, g, b))
    rgb = ImageEnhance.Contrast(rgb).enhance(1.08)
    rgb = ImageEnhance.Sharpness(rgb).enhance(1.12)
    rgb = ImageEnhance.Color(rgb).enhance(0.95)
    rgb = ImageEnhance.Brightness(rgb).enhance(1.01)

    # Subtle cool studio rim highlight along silhouette
    edge = a.filter(ImageFilter.FIND_EDGES).filter(ImageFilter.GaussianBlur(radius=3))
    rim = Image.new("RGB", rgb.size, (150, 185, 235))
    rim_mask = edge.point(lambda p: min(65, int(p * 0.45)))
    rgb.paste(rim, (0, 0), rim_mask)
    edge.close()
    rim.close()
    rim_mask.close()

    rr, gg, bb = rgb.split()
    graded = Image.merge("RGBA", (rr, gg, bb, a))
    rgb.close()
    im.close()
    return graded


def _anchor_drop_shadow(anchor_rgba, offset=(10, 14), blur=22, opacity=120):
    alpha = anchor_rgba.split()[3]
    sh_alpha = alpha.point(lambda p: int(p * opacity / 255))
    shadow = Image.new(
        "RGBA",
        (anchor_rgba.width + abs(offset[0]) + blur * 2, anchor_rgba.height + abs(offset[1]) + blur * 2),
        (0, 0, 0, 0),
    )
    black = Image.new("RGBA", anchor_rgba.size, (0, 0, 0, 255))
    black.putalpha(sh_alpha)
    shadow.alpha_composite(black, (blur + max(0, offset[0]), blur + max(0, offset[1])))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=blur))
    black.close()
    sh_alpha.close()
    return shadow, (-blur + min(0, offset[0]), -blur + min(0, offset[1]))


def _draw_monitor_photo(canvas, rect, photo_path, topic_slug="", illustrative=False):
    """Fill the studio LED monitor with the primary verified news visual:
    blurred/graded edge-fill + crisp foreground frame + minimal topic slug."""
    x, y, w, h = rect
    # Outer metallic shadow + bezel
    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle((x - 8, y - 4, x + w + 10, y + h + 14), 12, fill=(0, 0, 0, 145))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=10))
    canvas.alpha_composite(shadow)
    shadow.close()

    frame = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    fd = ImageDraw.Draw(frame)
    fd.rounded_rectangle((x - 4, y - 4, x + w + 4, y + h + 4), 10,
                         fill=SLATE + (255,), outline=(148, 163, 184, 130), width=2)
    fd.line([(x + 8, y - 4), (x + w - 8, y - 4)], fill=CRIMSON + (255,), width=4)
    canvas.alpha_composite(frame)
    frame.close()

    # Populate monitor interior
    if photo_path and os.path.isfile(photo_path):
        with Image.open(photo_path) as raw:
            src = raw.convert("RGB")
        # Blurred/graded edge fill
        bg_fill = ImageOps.fit(src, (w, h), method=Image.Resampling.LANCZOS)
        bg_fill = bg_fill.filter(ImageFilter.GaussianBlur(radius=22))
        bg_fill = ImageEnhance.Brightness(bg_fill).enhance(0.55)
        # Crisp foreground frame (contain so nothing important crops)
        fg_fit = ImageOps.contain(src, (w, h), method=Image.Resampling.LANCZOS)
        fg_fit = ImageEnhance.Contrast(fg_fit).enhance(1.06)
        bg_fill.paste(fg_fit, ((w - fg_fit.width) // 2, (h - fg_fit.height) // 2))
        src.close()
        fg_fit.close()
        canvas.alpha_composite(bg_fill.convert("RGBA"), (x, y))
        bg_fill.close()
    else:
        # Clean editorial slate card (NO fake bar charts!)
        card = _vertical_gradient(w, h, SLATE, (22, 30, 48), OBSIDIAN).convert("RGBA")
        cd = ImageDraw.Draw(card)
        cd.text((w // 2, h // 2 - 20), brand.MASTHEAD, font=brand.font(68), fill=CRISP_WHITE + (245,), anchor="mm")
        cd.rectangle((w // 2 - 70, h // 2 + 30, w // 2 + 70, h // 2 + 36), fill=CRIMSON + (255,))
        cd.text((w // 2, h // 2 + 70), brand.MASTHEAD_SUB, font=brand.font(34), fill=MUTED_LIGHT + (235,), anchor="mm")
        canvas.alpha_composite(card, (x, y))
        card.close()

    # Subtle top-left topic slug pill inside monitor (Layer 1 of 3)
    if topic_slug:
        pill = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        pd = ImageDraw.Draw(pill)
        tf = brand.font(24)
        tw = int(tf.getlength(topic_slug)) + 32
        pd.rounded_rectangle((x + 20, y + 20, x + 20 + tw, y + 60), 6, fill=CRIMSON + (242,))
        pd.text((x + 20 + tw // 2, y + 40), topic_slug, font=tf, fill=CRISP_WHITE + (255,), anchor="mm")
        if illustrative:
            lf = brand.font(21)
            lw = int(lf.getlength(SYMBOLIC_BADGE)) + 24
            pd.rounded_rectangle((x + w - 20 - lw, y + 20, x + w - 20, y + 56), 6,
                                 fill=OBSIDIAN + (215,), outline=CRISP_WHITE + (140,), width=1)
            pd.text((x + w - 20 - lw // 2, y + 38), SYMBOLIC_BADGE, font=lf, fill=CRISP_WHITE + (255,), anchor="mm")
        canvas.alpha_composite(pill)
        pill.close()


def _draw_broadcast_desk_16x9(canvas, desk_top_y=700):
    """100% opaque modern obsidian news desk covering anchor's standing hands completely."""
    w, h = canvas.size
    x0, x1 = 1170, w
    y_front = desk_top_y + 38
    y_bot = 846

    desk = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(desk)
    d.polygon([(x0 + 28, desk_top_y), (x1, desk_top_y), (x1, y_front), (x0, y_front)], fill=SLATE + (255,))
    d.rectangle((x0, y_front, x1, y_bot), fill=OBSIDIAN + (255,))
    canvas.alpha_composite(desk)
    desk.close()

    sheen = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    hd = ImageDraw.Draw(sheen)
    hd.polygon([(x0 + 44, desk_top_y + 4), (x1 - 24, desk_top_y + 4), (x1 - 40, desk_top_y + 18), (x0 + 24, desk_top_y + 18)],
               fill=(248, 250, 252, 24))
    hd.polygon([(x0 + 90, y_front), (x0 + 250, y_front), (x0 + 170, y_bot), (x0 + 20, y_bot)],
               fill=(148, 163, 184, 22))
    canvas.alpha_composite(sheen)
    sheen.close()

    trim = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    td = ImageDraw.Draw(trim)
    td.rectangle((x0, y_front - 3, x1, y_front + 2), fill=CRIMSON + (255,))
    td.rectangle((x0, y_bot - 2, x1, y_bot), fill=(148, 163, 184, 110))
    cx = (x0 + x1) // 2 + 12
    td.text((cx, y_front + 44), "BANGLAR VOICE", font=brand.latin_font(26), fill=CRISP_WHITE + (235,), anchor="mm")
    canvas.alpha_composite(trim)
    trim.close()


def _draw_broadcast_desk_9x16(canvas, desk_top_y=1246):
    """100% opaque modern obsidian news desk for 9:16 Act 1 studio."""
    w, h = canvas.size
    y_front = desk_top_y + 38
    y_bot = 1446

    desk = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(desk)
    d.polygon([(0, desk_top_y + 6), (w, desk_top_y + 6), (w, y_front), (0, y_front)], fill=SLATE + (255,))
    d.rectangle((0, y_front, w, y_bot), fill=OBSIDIAN + (255,))
    canvas.alpha_composite(desk)
    desk.close()

    sheen = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    hd = ImageDraw.Draw(sheen)
    hd.polygon([(64, desk_top_y + 10), (w - 64, desk_top_y + 10), (w - 32, desk_top_y + 24), (32, desk_top_y + 24)],
               fill=(248, 250, 252, 24))
    hd.polygon([(130, y_front), (340, y_front), (230, y_bot), (40, y_bot)], fill=(148, 163, 184, 20))
    canvas.alpha_composite(sheen)
    sheen.close()

    trim = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    td = ImageDraw.Draw(trim)
    td.rectangle((0, y_front - 3, w, y_front + 2), fill=CRIMSON + (255,))
    td.text((w // 2, y_front + 46), "BANGLAR VOICE · 24 NEWS", font=brand.latin_font(26), fill=CRISP_WHITE + (240,), anchor="mm")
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


def build_act1_studio_composite(
    out_png,
    headline,
    category_label="",
    source_name="",
    lead_photo_path=None,
    illustrative=False,
    is_breaking=False,
    anchor_path=None,
    vertical=False,
    now=None,
):
    """Build a single high-resolution Act 1 studio composite PNG (for smooth 1.00->1.03 push-in).
    Strictly caps visible graphic layers at 3: (1) top bug, (2) monitor topic slug, (3) headline strap."""
    w, h = (1080, 1920) if vertical else (1920, 1080)
    now = now or datetime.now(timezone(timedelta(hours=6)))
    canvas = _draw_studio_backdrop(w, h, is_vertical=vertical)

    # Layer 1: Primary news visual inside LED monitor (blurred edge-fill + crisp foreground)
    mon_rect = MON_9X16 if vertical else MON_16X9
    topic_slug = ("BREAKING | " + (category_label or "সর্বশেষ")) if is_breaking else (category_label or "সর্বশেষ")
    _draw_monitor_photo(canvas, mon_rect, lead_photo_path, topic_slug=topic_slug, illustrative=illustrative)

    # Presenter drawn on stage (behind opaque desk!)
    resolved_anchor = resolve_anchor_path(anchor_path)
    if resolved_anchor:
        try:
            target_h = 620 if vertical else 790
            anchor_img = _grade_and_prep_anchor(resolved_anchor, target_h=target_h)
            ax = (w // 2 - anchor_img.width // 2) if vertical else (1505 - anchor_img.width // 2)
            ay = 808 if vertical else 132
            sh, (sox, soy) = _anchor_drop_shadow(anchor_img, offset=(8, 12), blur=20, opacity=115)
            canvas.alpha_composite(sh, (ax + sox, ay + soy))
            sh.close()
            canvas.alpha_composite(anchor_img, (ax, ay))
            anchor_img.close()
        except Exception as e:
            log.warning("Act 1 anchor compositing fallback triggered: %s", e)
            resolved_anchor = ""

    # Opaque broadcast desk -> completely hides standing hands
    if vertical:
        _draw_broadcast_desk_9x16(canvas, desk_top_y=1246)
    else:
        _draw_broadcast_desk_16x9(canvas, desk_top_y=700)

    # Layer 2: Minimal top-left brand bug inside safe margins
    hud = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(hud)
    if vertical:
        # >= 10% top safe margin (y=192+)
        d.rounded_rectangle((72, 196, 468, 244), 6, fill=OBSIDIAN + (225,))
        d.rectangle((72, 196, 78, 244), fill=CRIMSON + (255,))
        d.text((94, 220), f"{brand.MASTHEAD} · {brand.MASTHEAD_SUB}", font=brand.font(24),
               fill=CRISP_WHITE + (255,), anchor="lm")

        # Layer 3: Single crisp headline strap (safe bottom margin >= 10%)
        card_top, card_bot = 1438, 1696
        d.rounded_rectangle((72, card_top, w - 72, card_bot), 10, fill=OBSIDIAN + (238,))
        d.rectangle((72, card_top, 84, card_bot), fill=CRIMSON + (255,))
        lines, hf, size = _fit_headline_lines(headline, w - 208, start_size=46, min_size=30, max_lines=3)
        line_h = int(size * 1.38)
        start_y = card_top + (card_bot - card_top - len(lines) * line_h) // 2 + line_h // 2
        for i, line in enumerate(lines):
            d.text((112, start_y + i * line_h), line, font=hf, fill=CRISP_WHITE + (255,), anchor="lm")
    else:
        # >= 6% horizontal safe margin (x=116+)
        d.rounded_rectangle((116, 76, 512, 128), 6, fill=OBSIDIAN + (228,))
        d.rectangle((116, 76, 124, 128), fill=CRIMSON + (255,))
        d.text((142, 102), f"{brand.MASTHEAD} · {brand.MASTHEAD_SUB}", font=brand.font(26),
               fill=CRISP_WHITE + (255,), anchor="lm")

        # Minimal top-right BDT stamp (single discreet chip)
        stamp = brand._bdt_stamp(now)
        d.text((w - 116, 102), stamp, font=brand.latin_font(22), fill=MUTED_LIGHT + (225,), anchor="rm")

        # Layer 3: Single clean lower-third headline strap (zero duplicate ticker/side card!)
        card_top, card_bot = 842, 988
        d.rounded_rectangle((116, card_top, w - 116, card_bot), 8, fill=OBSIDIAN + (242,))
        d.rectangle((116, card_top, 130, card_bot), fill=CRIMSON + (255,))
        lines, hf, size = _fit_headline_lines(headline, w - 310, start_size=48, min_size=32, max_lines=2)
        line_h = int(size * 1.34)
        start_y = card_top + (card_bot - card_top - len(lines) * line_h) // 2 + line_h // 2
        for i, line in enumerate(lines):
            d.text((158, start_y + i * line_h), line, font=hf, fill=CRISP_WHITE + (255,), anchor="lm")

    canvas.alpha_composite(hud)
    hud.close()
    canvas.convert("RGB").save(out_png)
    canvas.close()
    gc.collect()
    return out_png, bool(resolved_anchor)


def build_act2_bug_png(out_png, location_label=DEFAULT_LOCATION, illustrative=False, vertical=False):
    """Minimal NYT-style top-left location/source bug for Act 2 full-screen reportage."""
    w, h = (1080, 1920) if vertical else (1920, 1080)
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    label = (location_label or DEFAULT_LOCATION).strip()
    if vertical:
        x, y, fsz, box_h = 72, 200, 26, 52
    else:
        x, y, fsz, box_h = 116, 72, 26, 52
    f = brand.font(fsz)
    tw = int(f.getlength(label)) + 38
    d.rounded_rectangle((x, y, x + tw, y + box_h), 6, fill=OBSIDIAN + (209,))  # ~82% opacity
    d.rectangle((x, y, x + 6, y + box_h), fill=CRIMSON + (255,))
    d.text((x + 22, y + box_h // 2), label, font=f, fill=CRISP_WHITE + (255,), anchor="lm")

    if illustrative:
        lf = brand.font(22)
        lw = int(lf.getlength(SYMBOLIC_BADGE)) + 28
        bx = w - (72 if vertical else 116) - lw
        d.rounded_rectangle((bx, y + 4, bx + lw, y + box_h - 4), 6,
                            fill=OBSIDIAN + (209,), outline=CRISP_WHITE + (135,), width=1)
        d.text((bx + lw // 2, y + box_h // 2), SYMBOLIC_BADGE, font=lf, fill=CRISP_WHITE + (255,), anchor="mm")

    img.save(out_png)
    img.close()
    return out_png


def build_act2_disclosure_png(out_png, vertical=False):
    """Subtle final 3-second editorial disclosure strip inside safe margins."""
    w, h = (1080, 1920) if vertical else (1920, 1080)
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    text = brand.DISCLOSURE_LINE
    if vertical:
        f = brand.font_regular(21)
        lines = brand._wrap_truncate(text, f, w - 180, max_lines=2)
        box_h = len(lines) * 32 + 24
        y0 = h - 208 - box_h
        d.rounded_rectangle((72, y0, w - 72, y0 + box_h), 6, fill=OBSIDIAN + (214,))
        d.rectangle((72, y0, w - 72, y0 + 3), fill=CRIMSON + (255,))
        for i, line in enumerate(lines):
            d.text((w // 2, y0 + 24 + i * 32), line, font=f, fill=CRISP_WHITE + (235,), anchor="mm")
    else:
        f = brand.font_regular(22)
        tw = int(f.getlength(text)) + 48
        box_h = 46
        x0 = (w - tw) // 2
        y0 = h - 102
        d.rounded_rectangle((x0, y0, x0 + tw, y0 + box_h), 6, fill=OBSIDIAN + (214,))
        d.rectangle((x0, y0, x0 + tw, y0 + 3), fill=CRIMSON + (255,))
        d.text((w // 2, y0 + box_h // 2 + 2), text, font=f, fill=CRISP_WHITE + (235,), anchor="mm")

    img.save(out_png)
    img.close()
    return out_png


# Legacy-compatible aliases kept so older callers never break
def build_studio_layers_16x9(out_bg, out_fg, headline, category_label="", source_name="",
                             illustrative=False, is_breaking=False, anchor_path=None, now=None):
    return build_act1_studio_composite(
        out_fg, headline=headline, category_label=category_label, source_name=source_name,
        illustrative=illustrative, is_breaking=is_breaking, anchor_path=anchor_path,
        vertical=False, now=now,
    )


def build_studio_layers_9x16(out_bg, out_fg, headline, category_label="", source_name="",
                             illustrative=False, is_breaking=False, anchor_path=None, now=None):
    return build_act1_studio_composite(
        out_fg, headline=headline, category_label=category_label, source_name=source_name,
        illustrative=illustrative, is_breaking=is_breaking, anchor_path=anchor_path,
        vertical=True, now=now,
    )
