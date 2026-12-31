"""Brand rendering for bv-video-renderer: channel bug, breaking badge, ticker,
16:9 & 9:16 outro cards, 9:16 blurred-canvas vertical overlay, and 1080x1350 photocard.

Requires: Pillow (with libraqm + libharfbuzz), requests.
Set BV_FONT to the Bengali bold .ttf and optionally BV_LATIN_FONT to a Latin bold .ttf.
Low-RAM hardened for 512 MB Render fallback containers.
"""
import gc
import io
import logging
import os
import re
import subprocess
from datetime import datetime, timedelta, timezone

import requests
from PIL import Image, ImageDraw, ImageFont, ImageOps, features

log = logging.getLogger("brand")
# Strict Broadcast Editorial Palette (NYT + Jamuna/Somoy TV)
OBSIDIAN = (11, 15, 25)      # #0B0F19
SLATE = (17, 24, 39)         # #111827
CRISP_WHITE = (248, 250, 252) # #F8FAFC
CRIMSON = (220, 38, 38)      # #DC2626
GOLD = (212, 175, 55)        # subtle secondary hairline only
RED, NAVY, WHITE = CRIMSON, OBSIDIAN, CRISP_WHITE
NAVY_DARK = (7, 10, 18)
DISCLOSURE_LINE = "সূত্র: বাংলার ভয়েস ডেস্ক · banglarvoice24news.com · AI কণ্ঠস্বর ও সম্পাদনা সহায়তা ব্যবহৃত" 
UA = "Mozilla/5.0 (compatible; BanglarVoiceBot/1.0; +https://banglarvoice24news.com)"
MAX_IMAGE_BYTES = 6 * 1024 * 1024  # 6 MB cap keeps peak RAM safe on 512 MB free tier

MASTHEAD = "বাংলার ভয়েস"
MASTHEAD_SUB = "২৪ নিউজ"
DOMAIN = "banglarvoice24news.com"
CREDIT_LINE = (
    "বাংলার ভয়েস প্রোডাকশন হাউস থেকে পরিচালিত "
    "জিয়া আর্টিফিশিয়াল ইন্টেলিজেন্স রিসার্চ সেন্টার কর্তৃক প্রকাশিত"
)
TICKER = (
    "এআই প্রযুক্তিতে বাংলাদেশের প্রথম ২৪/৭ পূর্ণাঙ্গ ডিজিটাল গণমাধ্যম 'বাংলার ভয়েস'-এর "
    "সম্প্রচার চলছে। আপনার মূল্যবান মতামত ও পরামর্শ পাঠান: Info@banglarvoice24news.com"
)
OUTRO_TTS = "বিস্তারিত জানতে ভিজিট করুন বাংলার ভয়েস ওয়েবসাইট।"

# Noto Sans Bengali lacks Latin letters (A-Z, a-z, @, :, /, .): always shape Latin runs with a verified Latin bold font.
LATIN = re.compile(r"([A-Za-z0-9@\u00b7\u2022\u2014][A-Za-z0-9@.:/_\-\u00b7\u2022\u2014]*(?:[ \t]+[A-Za-z0-9@\u00b7\u2022\u2014][A-Za-z0-9@.:/_\-\u00b7\u2022\u2014]*)*)")
_HERE = os.path.dirname(os.path.abspath(__file__))
_BUNDLED_FONTS_DIR = os.path.normpath(os.path.join(_HERE, "..", "scripts", "pipeline", "fonts"))
_BUNDLED_BN_BOLD = os.path.join(_BUNDLED_FONTS_DIR, "NotoSansBengali-Bold.ttf")
_BUNDLED_BN_REG = os.path.join(_BUNDLED_FONTS_DIR, "NotoSansBengali-Regular.ttf")
_BUNDLED_HIND_REG = os.path.join(_BUNDLED_FONTS_DIR, "HindSiliguri-Regular.ttf")

_EXPLICIT_LATIN = (
    os.environ.get("BV_LATIN_FONT", "").strip(),
    "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
    _BUNDLED_HIND_REG,
)
_FC_MATCH_LATIN = (
    "Noto Sans:bold",
    "DejaVu Sans:bold",
    "Liberation Sans:bold",
    "FreeSans:bold",
)
_text, _length = ImageDraw.ImageDraw.text, ImageFont.FreeTypeFont.getlength
_LATIN_PATH = None
_BN_PATH = None
_BN_REG_PATH = None
_LATIN_CACHE = {}
_FONT_CACHE = {}


def _font_has_glyphs(path, sample_chars):
    if not path or not os.path.isfile(path):
        return False
    try:
        kw = {"layout_engine": ImageFont.Layout.RAQM} if features.check("raqm") else {}
        f = ImageFont.truetype(path, 32, **kw)
        missing = f.getmask("\U0010FFFD")
        missing_sig = (missing.size, bytes(missing))
        for ch in sample_chars:
            g = f.getmask(ch)
            if (g.size, bytes(g)) == missing_sig:
                return False
        return True
    except Exception:
        return False


def _fc_match(pattern):
    try:
        out = subprocess.check_output(
            ["fc-match", "-f", "%{file}", pattern],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=5,
        ).strip()
        return out if out and os.path.isfile(out) else ""
    except Exception:
        return ""


def _resolve_latin_font_path():
    global _LATIN_PATH
    if _LATIN_PATH is not None:
        return _LATIN_PATH
    candidates = list(_EXPLICIT_LATIN) + [_fc_match(p) for p in _FC_MATCH_LATIN]
    for candidate in candidates:
        if candidate and _font_has_glyphs(candidate, ("B", "a", "@", ":", "/", ".")):
            _LATIN_PATH = os.path.realpath(candidate)
            return _LATIN_PATH
    _LATIN_PATH = ""
    log.error("NO verified Latin bold font found — Latin characters would render as tofu!")
    return _LATIN_PATH


def _resolve_bn_font_path():
    global _BN_PATH
    if _BN_PATH is not None:
        return _BN_PATH
    env_path = os.environ.get("BV_FONT", "").strip()
    candidates = [
        env_path,
        _BUNDLED_BN_BOLD,
        "/usr/share/fonts/truetype/noto/NotoSansBengali-Bold.ttf",
        _fc_match("Noto Sans Bengali:bold"),
    ]
    for candidate in candidates:
        if candidate and _font_has_glyphs(candidate, ("\u0995", "\u09ac", "যুক্তবর্ণ")):
            _BN_PATH = os.path.realpath(candidate)
            return _BN_PATH
    _BN_PATH = env_path
    return _BN_PATH


def _resolve_bn_regular_font_path():
    global _BN_REG_PATH
    if _BN_REG_PATH is not None:
        return _BN_REG_PATH
    env_path = os.environ.get("BV_FONT_REGULAR", "").strip()
    candidates = [
        env_path,
        _BUNDLED_BN_REG,
        _BUNDLED_HIND_REG,
        "/usr/share/fonts/truetype/noto/NotoSansBengali-Regular.ttf",
        _fc_match("Noto Sans Bengali:regular"),
        _resolve_bn_font_path(),
    ]
    for candidate in candidates:
        if candidate and _font_has_glyphs(candidate, ("\u0995", "\u09ac", "যুক্তবর্ণ")):
            _BN_REG_PATH = os.path.realpath(candidate)
            return _BN_REG_PATH
    _BN_REG_PATH = _resolve_bn_font_path()
    return _BN_REG_PATH


def _get_latin_font(size):
    path = _resolve_latin_font_path()
    if not path:
        return None
    key = (path, int(size))
    if key not in _LATIN_CACHE:
        kw = {"layout_engine": ImageFont.Layout.RAQM} if features.check("raqm") else {}
        _LATIN_CACHE[key] = ImageFont.truetype(path, int(size), **kw)
    return _LATIN_CACHE[key]


def _runs(text, f):
    latin = _get_latin_font(f.size)
    if latin is None:
        return [(text, f)]
    return [(part, latin if i % 2 else f) for i, part in enumerate(LATIN.split(text)) if part]


def _mixed(text, f):
    if not (isinstance(text, str) and isinstance(f, ImageFont.FreeTypeFont)):
        return False
    latin_path = _resolve_latin_font_path()
    if not latin_path:
        return False
    try:
        if os.path.realpath(getattr(f, "path", "")) == latin_path:
            return False
    except Exception:
        pass
    return LATIN.search(text) is not None


def _getlength(self, text, *args, **kw):
    if not _mixed(text, self):
        return _length(self, text, *args, **kw)
    return sum(_length(f, part) for part, f in _runs(text, self))


def _draw(self, xy, text, fill=None, font=None, anchor=None, **kw):
    if not _mixed(text, font):
        return _text(self, xy, text, fill=fill, font=font, anchor=anchor, **kw)
    anchor = anchor or "la"
    x, y = xy
    x -= _getlength(font, text) * {"l": 0, "m": 0.5, "r": 1}[anchor[0]]
    up, down = font.getmetrics()
    y += {"a": up, "m": (up - down) / 2, "s": 0}[anchor[1]]
    for part, f in _runs(text, font):
        _text(self, (x, y), part, fill=fill, font=f, anchor="ls", **kw)
        x += _length(f, part)


ImageDraw.ImageDraw.text, ImageFont.FreeTypeFont.getlength = _draw, _getlength


def font(size):
    path = _resolve_bn_font_path()
    if not os.path.isfile(path):
        raise RuntimeError(f"BV_FONT not found: {path!r}")
    if not features.check("raqm"):
        raise RuntimeError("Pillow lacks libraqm: Bengali conjuncts would break")
    key = (path, int(size))
    cached = _FONT_CACHE.get(key)
    if cached is not None:
        return cached
    f = ImageFont.truetype(path, int(size), layout_engine=ImageFont.Layout.RAQM)
    a, b = f.getmask("\u09ac"), f.getmask("\U0010FFFD")
    if (a.size, bytes(a)) == (b.size, bytes(b)):
        raise RuntimeError(f"BV_FONT has no Bengali glyphs: {path}")
    _FONT_CACHE[key] = f
    return f


def font_regular(size):
    path = _resolve_bn_regular_font_path()
    if not path or not os.path.isfile(path):
        return font(size)
    if not features.check("raqm"):
        raise RuntimeError("Pillow lacks libraqm: Bengali conjuncts would break")
    key = ("reg", path, int(size))
    cached = _FONT_CACHE.get(key)
    if cached is not None:
        return cached
    f = ImageFont.truetype(path, int(size), layout_engine=ImageFont.Layout.RAQM)
    _FONT_CACHE[key] = f
    return f


def latin_font(size):
    f = _get_latin_font(size)
    if f is not None:
        return f
    return font(size)


def _bdt_stamp(now=None):
    now = now or datetime.now(timezone(timedelta(hours=6)))
    months = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split()
    return f"{now.day:02d} {months[now.month - 1]} {now.year} | {now:%H:%M} BDT"


def _wrap(text, f, width, max_lines=3):
    lines = [""]
    for word in (text or "").split():
        trial = f"{lines[-1]} {word}".strip()
        if f.getlength(trial) <= width or not lines[-1]:
            lines[-1] = trial
        else:
            lines.append(word)
    return lines if len(lines) <= max_lines else None


def _wrap_truncate(text, f, width, max_lines=3):
    """Wrap safely and append ellipsis if even smallest font exceeds max_lines."""
    words = (text or "").split()
    lines = []
    current = ""
    for idx, word in enumerate(words):
        trial = f"{current} {word}".strip()
        if f.getlength(trial) <= width or not current:
            current = trial
        else:
            lines.append(current)
            if len(lines) == max_lines - 1:
                current = " ".join(words[idx:])
                break
            current = word
    if current and len(lines) < max_lines:
        lines.append(current)
    if lines and f.getlength(lines[-1]) > width:
        last = lines[-1]
        while last and f.getlength(last + "…") > width:
            last = last.rsplit(" ", 1)[0] if " " in last else last[:-1]
        lines[-1] = (last.rstrip(" ,।") + "…") if last else "…"
    return lines or [""]


def channel_bug(out, now=None):
    """Transparent PNG for the video's top-right corner (1920x1080 frame)."""
    img = Image.new("RGBA", (380, 196))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, 379, 142), 14, fill=NAVY + (240,), outline=GOLD + (200,), width=2)
    d.text((190, 44), MASTHEAD, font=font(44), fill=WHITE, anchor="mm")
    d.rounded_rectangle((100, 80, 280, 130), 25, fill=RED)
    d.text((190, 105), MASTHEAD_SUB, font=font(30), fill=WHITE, anchor="mm")
    stamp = _bdt_stamp(now)
    d.rounded_rectangle((0, 150, 379, 195), 8, fill=(0, 0, 0, 200))
    d.text((190, 173), stamp, font=latin_font(23), fill=WHITE, anchor="mm")
    img.save(out)
    img.close()
    return out


def breaking_badge(out):
    """High-contrast red BREAKING badge PNG for pulsing overlay on breaking stories."""
    img = Image.new("RGBA", (270, 74))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, 269, 73), 10, fill=RED + (255,), outline=WHITE + (240,), width=3)
    d.ellipse((18, 25, 42, 49), fill=WHITE)
    d.text((152, 37), "BREAKING", font=latin_font(34), fill=WHITE, anchor="mm")
    img.save(out)
    img.close()
    return out


def ticker_strip(out, height=66, text=None):
    """Wide PNG of the broadcast ticker; mixed Bengali+Latin safe."""
    f = font(32)
    ticker_text = (text or TICKER).strip()
    img = Image.new("RGBA", (min(12000, int(f.getlength(ticker_text)) + 80), height), NAVY + (255,))
    ImageDraw.Draw(img).text((40, height // 2), ticker_text, font=f, fill=WHITE, anchor="lm")
    img.save(out)
    img.close()
    return out


def outro_card(out, vertical=False):
    """Closing card with masthead, website, email, and mandatory credit line (16:9 or 9:16)."""
    W, H = (1080, 1920) if vertical else (1920, 1080)
    cx = W // 2
    img = Image.new("RGB", (W, H), NAVY)
    d = ImageDraw.Draw(img)
    d.rectangle((0, 0, W, 10), fill=RED)
    d.rectangle((0, H - 10, W, H), fill=RED)

    if vertical:
        d.text((cx, 620), MASTHEAD, font=font(86), fill=WHITE, anchor="mm")
        d.rounded_rectangle((cx - 135, 690, cx + 135, 760), 35, fill=RED)
        d.text((cx, 725), MASTHEAD_SUB, font=font(40), fill=WHITE, anchor="mm")
        d.text((cx, 830), "BANGLAR VOICE", font=latin_font(52), fill=GOLD, anchor="mm")
        d.rectangle((cx - 200, 900, cx + 200, 908), fill=GOLD)
        d.text((cx, 990), f"https://{DOMAIN}", font=latin_font(44), fill=WHITE, anchor="mm")
        d.text((cx, 1070), f"Info@{DOMAIN}", font=latin_font(38), fill=(203, 213, 225), anchor="mm")
        cf = font(30)
        credit_lines = _wrap_truncate(CREDIT_LINE, cf, W - 140, max_lines=3)
        for i, line in enumerate(credit_lines):
            d.text((cx, 1300 + i * 48), line, font=cf, fill=(226, 232, 240), anchor="mm")
        d.text((cx, 1520), "AI কণ্ঠস্বর ও সম্পাদনা সহায়তা ব্যবহৃত হয়েছে", font=font(26), fill=(148, 163, 184), anchor="mm")
    else:
        d.text((cx, 330), MASTHEAD, font=font(96), fill=WHITE, anchor="mm")
        d.rounded_rectangle((cx - 130, 410, cx + 130, 476), 33, fill=RED)
        d.text((cx, 443), MASTHEAD_SUB, font=font(38), fill=WHITE, anchor="mm")
        d.text((cx, 540), "BANGLAR VOICE", font=latin_font(54), fill=GOLD, anchor="mm")
        d.rectangle((cx - 220, 600, cx + 220, 608), fill=GOLD)
        d.text((cx, 675), f"https://{DOMAIN}", font=latin_font(48), fill=WHITE, anchor="mm")
        d.text((cx, 748), f"Info@{DOMAIN}", font=latin_font(40), fill=(203, 213, 225), anchor="mm")
        cf = font(28)
        credit_lines = _wrap_truncate(CREDIT_LINE, cf, W - 260, max_lines=2)
        for i, line in enumerate(credit_lines):
            d.text((cx, 872 + i * 44), line, font=cf, fill=(226, 232, 240), anchor="mm")
        d.text((cx, 995), "AI কণ্ঠস্বর ও সম্পাদনা সহায়তা ব্যবহৃত হয়েছে", font=font(24), fill=(148, 163, 184), anchor="mm")

    img.save(out)
    img.close()
    return out


def vertical_overlay(
    out,
    headline,
    category_label="",
    source_name="",
    illustrative=False,
    is_breaking=False,
    now=None,
):
    """Transparent 1080x1920 overlay for Pass 2 blurred-canvas Reels & Telegram video.
    Centered 16:9 frame sits cleanly at y=656..1264 (1080x608), completely uncropped."""
    W, H = 1080, 1920
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # Top brand header
    d.rectangle((0, 0, W, 178), fill=NAVY + (225,))
    d.rectangle((0, 0, W, 8), fill=RED + (255,))
    d.text((54, 62), MASTHEAD, font=font(52), fill=WHITE, anchor="lm")
    d.rounded_rectangle((54, 108, 220, 154), 23, fill=RED + (255,))
    d.text((137, 131), MASTHEAD_SUB, font=font(28), fill=WHITE, anchor="mm")

    stamp = _bdt_stamp(now)
    d.rounded_rectangle((W - 390, 48, W - 44, 102), 8, fill=(0, 0, 0, 190))
    d.text((W - 217, 75), stamp, font=latin_font(23), fill=WHITE, anchor="mm")

    if illustrative:
        lf = font(26)
        lw = int(lf.getlength("প্রতীকী ছবি")) + 32
        d.rounded_rectangle((W - 44 - lw, 112, W - 44, 158), 8, fill=(11, 22, 48, 235), outline=WHITE + (180,), width=2)
        d.text((W - 44 - lw // 2, 135), "প্রতীকী ছবি", font=lf, fill=WHITE, anchor="mm")

    # Category / BREAKING chip row directly above top headline card
    chip_y = 228
    cx = 48
    if is_breaking:
        d.rounded_rectangle((cx, chip_y, cx + 230, chip_y + 56), 8, fill=RED + (255,), outline=WHITE + (240,), width=2)
        d.ellipse((cx + 16, chip_y + 18, cx + 36, chip_y + 38), fill=WHITE)
        d.text((cx + 132, chip_y + 28), "BREAKING", font=latin_font(30), fill=WHITE, anchor="mm")
        cx += 248
    if category_label:
        cf = font(30)
        cw = int(cf.getlength(category_label)) + 38
        d.rounded_rectangle((cx, chip_y, cx + cw, chip_y + 56), 8, fill=GOLD + (255,))
        d.text((cx + cw // 2, chip_y + 28), category_label, font=cf, fill=NAVY, anchor="mm")

    # High-contrast top headline card sitting above the centered 16:9 video frame
    card_top, card_bot = 304, 622
    d.rounded_rectangle((44, card_top, W - 44, card_bot), 18, fill=NAVY + (236,), outline=RED + (235,), width=4)
    lines, hf, chosen_size = None, None, 38
    for size in range(56, 36, -4):
        trial = font(size)
        wrapped = _wrap(headline, trial, W - 156, max_lines=3)
        if wrapped:
            lines, hf, chosen_size = wrapped, trial, size
            break
    if not lines:
        chosen_size = 36
        hf = font(chosen_size)
        lines = _wrap_truncate(headline, hf, W - 156, max_lines=3)
    line_h = int(chosen_size * 1.42)
    block_h = len(lines) * line_h
    start_y = card_top + (card_bot - card_top - block_h) // 2 + line_h // 2
    for i, line in enumerate(lines):
        d.text((W // 2, start_y + i * line_h), line, font=hf, fill=WHITE, anchor="mm")

    # Subtle framing borders around the uncropped 16:9 viewport (y=656..1264)
    d.rectangle((0, 650, W, 656), fill=RED + (245,))
    d.rectangle((0, 1264, W, 1270), fill=RED + (245,))

    # Bottom branding + source + mandatory credit footer (below ASS captions area y=1320..1620)
    d.rectangle((0, 1680, W, H), fill=NAVY_DARK + (245,))
    d.rectangle((0, 1680, W, 1686), fill=GOLD + (255,))
    if source_name:
        d.text((W // 2, 1720), f"সূত্র: {source_name[:42]}", font=font(26), fill=(203, 213, 225), anchor="mm")
    d.text((W // 2, 1766), f"{DOMAIN}  |  বিস্তারিত প্রথম কমেন্টে", font=font(30), fill=WHITE, anchor="mm")
    cf_bot = font(22)
    credit_lines = _wrap_truncate(CREDIT_LINE, cf_bot, W - 96, max_lines=2)
    for i, line in enumerate(credit_lines):
        d.text((W // 2, 1824 + i * 32), line, font=cf_bot, fill=(203, 213, 225), anchor="mm")

    img.save(out)
    img.close()
    return out


def _download(url):
    """Stream-capped HTTPS image download to keep memory usage strictly bounded."""
    if not isinstance(url, str) or not url.startswith("https://"):
        raise ValueError("only HTTPS image URLs allowed")
    with requests.get(
        url,
        headers={"User-Agent": UA, "Accept": "image/jpeg,image/png,image/webp,image/*"},
        timeout=20,
        stream=True,
    ) as r:
        r.raise_for_status()
        ctype = (r.headers.get("content-type") or "").lower()
        if ctype and "svg" in ctype:
            raise ValueError("SVG images are not supported for broadcast cards")
        chunks = []
        total = 0
        for chunk in r.iter_content(chunk_size=65536):
            if not chunk:
                continue
            total += len(chunk)
            if total > MAX_IMAGE_BYTES:
                raise ValueError("source image exceeds 6 MB safety cap")
            chunks.append(chunk)
    raw = b"".join(chunks)
    del chunks
    with Image.open(io.BytesIO(raw)) as src:
        img = src.convert("RGB")
    del raw
    if min(img.size) < 300:
        img.close()
        raise ValueError("image too small")
    if max(img.size) > 1920:
        img.thumbnail((1920, 1920), Image.Resampling.LANCZOS)
    return img


def news_photo(url, rights_verified, category, fallback_dir="assets/fallback"):
    """Verified source photo, else our own category picture, else a plain brand card."""
    if url and rights_verified:
        try:
            return _download(url), False
        except Exception as e:
            log.warning("source image failed: %s", e)
    for name in (category or "general", "general"):
        path = os.path.join(fallback_dir, f"{name}.jpg")
        if os.path.isfile(path):
            with Image.open(path) as src:
                return src.convert("RGB"), True
    card = Image.new("RGB", (1080, 810), NAVY)
    d = ImageDraw.Draw(card)
    d.text((540, 350), MASTHEAD, font=font(96), fill=WHITE, anchor="mm")
    d.rounded_rectangle((415, 420, 665, 482), 31, fill=RED)
    d.text((540, 451), MASTHEAD_SUB, font=font(34), fill=WHITE, anchor="mm")
    return card, True


def photocard(headline, photo, illustrative=False, category_label="", source_name=""):
    """1080x1350 JPEG bytes: photo on top, masthead 'বাংলার ভয়েস' / '২৪ নিউজ', headline,
    domain + first-comment CTA, and mandatory full credit line."""
    W, H, PH = 1080, 1350, 770
    img = Image.new("RGB", (W, H), NAVY)
    try:
        fitted = ImageOps.fit(photo, (W, PH), method=Image.Resampling.LANCZOS)
        img.paste(fitted, (0, 0))
        fitted.close()
        grad = Image.new("L", (1, 280))
        grad.putdata([int(255 * (i / 279) ** 1.4) for i in range(280)])
        grad_full = grad.resize((W, 280))
        overlay_navy = Image.new("RGB", (W, 280), NAVY)
        img.paste(overlay_navy, (0, PH - 280), grad_full)
        grad.close()
        grad_full.close()
        overlay_navy.close()

        d = ImageDraw.Draw(img)
        # Masthead with "২৪ নিউজ" subtly underneath
        d.rounded_rectangle((36, 34, 322, 146), 14, fill=NAVY + (238,), outline=GOLD, width=2)
        d.text((179, 72), MASTHEAD, font=font(38), fill=WHITE, anchor="mm")
        d.rounded_rectangle((104, 102, 254, 138), 18, fill=RED)
        d.text((179, 120), MASTHEAD_SUB, font=font(22), fill=WHITE, anchor="mm")

        if category_label:
            cf = font(26)
            cw = int(cf.getlength(category_label)) + 36
            d.rounded_rectangle((36, PH - 66, 36 + cw, PH - 18), 6, fill=GOLD)
            d.text((36 + cw // 2, PH - 42), category_label, font=cf, fill=NAVY, anchor="mm")

        if illustrative:
            lf = font(28)
            lw = int(lf.getlength("প্রতীকী ছবি")) + 32
            d.rounded_rectangle((W - 36 - lw, 40, W - 36, 94), 8, fill=(11, 22, 48), outline=WHITE, width=2)
            d.text((W - 36 - lw // 2, 67), "প্রতীকী ছবি", font=lf, fill=WHITE, anchor="mm")

        lines = None
        hf = None
        chosen_size = 36
        for size in range(64, 35, -4):
            trial_font = font(size)
            wrapped = _wrap(headline, trial_font, W - 120)
            if wrapped:
                lines, hf, chosen_size = wrapped, trial_font, size
                break
        if not lines:
            chosen_size = 36
            hf = font(chosen_size)
            lines = _wrap_truncate(headline, hf, W - 120, max_lines=3)

        d.rectangle((60, 795, 180, 803), fill=RED)
        for i, line in enumerate(lines):
            d.text((60, 834 + i * int(chosen_size * 1.42)), line, font=hf, fill=WHITE)

        if source_name:
            sf = font(24)
            d.text((60, H - 182), f"সূত্র: {source_name[:40]}", font=sf, fill=(203, 213, 225), anchor="lm")

        # Footer: domain + CTA + mandatory full credit line
        d.rectangle((0, H - 152, W, H), fill=NAVY_DARK)
        d.rectangle((0, H - 152, W, H - 147), fill=RED)
        d.text(
            (W // 2, H - 114),
            f"{DOMAIN} | বিস্তারিত প্রথম কমেন্টে",
            font=font(30),
            fill=WHITE,
            anchor="mm",
        )
        cf_bot = font(22)
        credit_lines = _wrap_truncate(CREDIT_LINE, cf_bot, W - 80, max_lines=2)
        for i, line in enumerate(credit_lines):
            d.text((W // 2, H - 64 + i * 30), line, font=cf_bot, fill=(203, 213, 225), anchor="mm")

        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=90, optimize=True)
        return buf.getvalue()
    finally:
        img.close()
        gc.collect()
