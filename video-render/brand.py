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
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 BanglarVoiceBot/1.0"
)
MAX_IMAGE_BYTES = 8 * 1024 * 1024  # 8 MB cap keeps peak RAM safe on 512 MB free tier

MASTHEAD = "বাংলার ভয়েস"
MASTHEAD_SUB = "24 NEWS"
DOMAIN = "banglarvoice24news.com"
MONOGRAM_CHAR = "ব"
CTA_LABEL_BN = "বিস্তারিত প্রথম কমেন্টে"
CREDIT_LINE = (
    "বাংলার ভয়েস প্রোডাকশন হাউস ও জিয়া এআই রিসার্চ সেন্টার কর্তৃক প্রকাশিত"
)


def clean_source_label(source_name=""):
    """Return strictly 'বাংলার ভয়েস' for desk/default stories; strip 'সূত্র:' and 'ডেস্ক'."""
    raw = re.sub(r"\s+", " ", str(source_name or "")).strip()
    if not raw:
        return MASTHEAD
    cleaned = re.sub(r"^(?:সূত্র|সুত্র|Source)\s*[:ঃ\-–—]?\s*", "", raw, flags=re.I)
    cleaned = re.sub(r"\s*(?:ডেস্ক|Desk)\s*$", "", cleaned, flags=re.I).strip()
    if not cleaned or "বাংলার ভয়েস" in cleaned or "বাংলার ভয়েস" in cleaned or "banglar voice" in cleaned.lower():
        return MASTHEAD
    return cleaned[:40]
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
    d.rounded_rectangle((0, 0, 379, 142), 6, fill=NAVY + (242,), outline=GOLD + (210,), width=2)
    d.text((190, 46), MASTHEAD, font=font(44), fill=WHITE, anchor="mm")
    d.rounded_rectangle((96, 82, 284, 128), 4, fill=RED)
    d.text((190, 105), MASTHEAD_SUB, font=latin_font(26), fill=WHITE, anchor="mm")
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
        d.rounded_rectangle((cx - 140, 690, cx + 140, 756), 6, fill=RED)
        d.text((cx, 723), MASTHEAD_SUB, font=latin_font(36), fill=WHITE, anchor="mm")
        d.text((cx, 830), "BANGLAR VOICE", font=latin_font(52), fill=GOLD, anchor="mm")
        d.rectangle((cx - 200, 900, cx + 200, 906), fill=GOLD)
        d.text((cx, 990), f"https://{DOMAIN}", font=latin_font(44), fill=WHITE, anchor="mm")
        d.text((cx, 1070), f"Info@{DOMAIN}", font=latin_font(38), fill=(203, 213, 225), anchor="mm")
        cf = font(30)
        credit_lines = _wrap_truncate(CREDIT_LINE, cf, W - 140, max_lines=3)
        for i, line in enumerate(credit_lines):
            d.text((cx, 1300 + i * 48), line, font=cf, fill=(226, 232, 240), anchor="mm")
        d.text((cx, 1520), "AI কণ্ঠস্বর ও সম্পাদনা সহায়তা ব্যবহৃত হয়েছে", font=font(26), fill=(148, 163, 184), anchor="mm")
    else:
        d.text((cx, 330), MASTHEAD, font=font(96), fill=WHITE, anchor="mm")
        d.rounded_rectangle((cx - 140, 410, cx + 140, 474), 6, fill=RED)
        d.text((cx, 442), MASTHEAD_SUB, font=latin_font(34), fill=WHITE, anchor="mm")
        d.text((cx, 540), "BANGLAR VOICE", font=latin_font(54), fill=GOLD, anchor="mm")
        d.rectangle((cx - 220, 600, cx + 220, 606), fill=GOLD)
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
    d.rounded_rectangle((54, 108, 228, 152), 4, fill=RED + (255,))
    d.text((141, 130), MASTHEAD_SUB, font=latin_font(24), fill=WHITE, anchor="mm")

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


def _download(url, referer="https://banglarvoice24news.com/"):
    """Stream-capped HTTPS image download with browser headers to avoid CDN 403s."""
    if not isinstance(url, str) or not url.startswith("https://"):
        raise ValueError("only HTTPS image URLs allowed")
    headers = {
        "User-Agent": UA,
        "Accept": "image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,bn;q=0.8",
    }
    if referer:
        headers["Referer"] = referer
    with requests.get(
        url,
        headers=headers,
        timeout=25,
        stream=True,
        allow_redirects=True,
    ) as r:
        r.raise_for_status()
        ctype = (r.headers.get("content-type") or "").lower()
        if ctype and ("svg" in ctype or "html" in ctype):
            raise ValueError(f"unsupported content-type for card image: {ctype}")
        chunks = []
        total = 0
        for chunk in r.iter_content(chunk_size=65536):
            if not chunk:
                continue
            total += len(chunk)
            if total > MAX_IMAGE_BYTES:
                raise ValueError("source image exceeds 8 MB safety cap")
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


def news_photo(
    url,
    rights_verified,
    category,
    fallback_dir="assets/fallback",
    used_keys=None,
    allow_blank_fallback=True,
):
    """Verified source photo, else local category picture, else luxury dark canvas (if allowed)."""
    if url and rights_verified:
        try:
            return _download(url), False
        except Exception as e:
            log.warning("source image failed: %s", e)
    used = used_keys or set()
    for name in (category or "general", "general"):
        path = os.path.join(fallback_dir, f"{name}.jpg")
        if os.path.isfile(path) and f"local:{os.path.realpath(path)}" not in used:
            with Image.open(path) as src:
                return src.convert("RGB"), True
    if not allow_blank_fallback:
        raise RuntimeError("no verified or fallback photograph available for photocard")
    # Luxury obsidian broadcast canvas (offline/dry-run preview fallback only)
    card = Image.new("RGB", (1080, 1350), OBSIDIAN)
    d = ImageDraw.Draw(card)
    for y in range(1350):
        t = y / 1349.0
        r = int(10 + 10 * (1 - t))
        g = int(14 + 18 * (1 - t))
        b = int(26 + 26 * (1 - t))
        d.line((0, y, 1080, y), fill=(r, g, b))
    # Subtle architectural hairline grid
    for x in range(0, 1080, 90):
        d.line((x, 0, x, 1350), fill=(255, 255, 255, 10) if card.mode == "RGBA" else (24, 32, 48), width=1)
    for y in range(0, 1350, 90):
        d.line((0, y, 1080, y), fill=(24, 32, 48), width=1)
    d.ellipse((280, 290, 800, 810), outline=(58, 66, 86), width=2)
    d.text((540, 520), MONOGRAM_CHAR, font=font(240), fill=(36, 46, 68), anchor="mm")
    return card, True


def photocard(
    headline,
    photo,
    illustrative=False,
    category_label="",
    source_name="",
    is_breaking=False,
    when=None,
):
    """Luxury NYT/Reuters/BBC Bangla 1080x1350 JPEG bytes:
    - Top-left masthead: 'বাংলার ভয়েস' / uppercase '24 NEWS'
    - Top-right dynamic BDT publication timestamp + optional 'প্রতীকী ছবি'
    - Full-bleed crisp central photo with deep high-contrast editorial scrim
    - Dynamic category eyebrow + monumental headline
    - High-contrast luxury gold 'বিস্তারিত প্রথম কমেন্টে →' CTA + banglarvoice24news.com
    - Strictly 'বাংলার ভয়েস' source line (no 'সূত্র:', no 'ডেস্ক')
    - Circular bottom-right monogram 'ব'
    - Mobile-friendly readable attribution footer line
    """
    W, H = 1080, 1350
    img = Image.new("RGB", (W, H), (5, 8, 15))
    try:
        # Full-bleed hero photograph (central area unobstructed & crisp)
        fitted = ImageOps.fit(photo, (W, H), method=Image.Resampling.LANCZOS, centering=(0.5, 0.25))
        img.paste(fitted, (0, 0))
        fitted.close()

        # Subtle top scrim for crisp masthead & dateline legibility
        top_h = 220
        top_mask = Image.new("L", (1, top_h))
        top_mask.putdata([int(175 * (1 - i / (top_h - 1)) ** 1.6) for i in range(top_h)])
        top_full = top_mask.resize((W, top_h))
        top_veil = Image.new("RGB", (W, top_h), (5, 8, 15))
        img.paste(top_veil, (0, 0), top_full)
        top_mask.close()
        top_full.close()
        top_veil.close()

        # Deep velvety luxury bottom scrim for effortless contrast over any photo
        bot_h = 680
        bot_mask = Image.new("L", (1, bot_h))
        bot_mask.putdata([int(248 * min(1.0, (i / (bot_h - 1)) ** 1.45 * 1.12)) for i in range(bot_h)])
        bot_full = bot_mask.resize((W, bot_h))
        bot_veil = Image.new("RGB", (W, bot_h), (5, 8, 15))
        img.paste(bot_veil, (0, H - bot_h), bot_full)
        bot_mask.close()
        bot_full.close()
        bot_veil.close()

        d = ImageDraw.Draw(img)

        # Top luxury crimson + antique gold accent hairline
        d.rectangle((0, 0, W, 6), fill=CRIMSON)
        d.rectangle((0, 6, W, 8), fill=GOLD)

        # Top-Left Masthead Plate: বাংলার ভয়েস / 24 NEWS
        d.rectangle((56, 48, 344, 154), fill=(9, 14, 24), outline=GOLD, width=2)
        d.rectangle((56, 48, 63, 154), fill=CRIMSON)
        d.text((204, 86), MASTHEAD, font=font(36), fill=WHITE, anchor="mm")
        d.rectangle((108, 114, 300, 144), fill=CRIMSON)
        d.text((204, 129), MASTHEAD_SUB, font=latin_font(19), fill=WHITE, anchor="mm")

        # Top-Right Dynamic BDT Timestamp + optional illustrative tag
        stamp = _bdt_stamp(when)
        tf = latin_font(18)
        tw = int(tf.getlength(stamp)) + 34
        d.rectangle((W - 56 - tw, 50, W - 56, 94), fill=(9, 14, 24), outline=(140, 120, 62), width=1)
        d.rectangle((W - 56 - tw, 50, W - 56 - tw + 4, 94), fill=GOLD)
        d.text((W - 56 - tw // 2 + 2, 72), stamp, font=tf, fill=WHITE, anchor="mm")

        if illustrative:
            lf = font(21)
            lw = int(lf.getlength("প্রতীকী ছবি")) + 30
            d.rectangle((W - 56 - lw, 106, W - 56, 146), fill=(9, 14, 24), outline=(226, 232, 240), width=1)
            d.text((W - 56 - lw // 2, 126), "প্রতীকী ছবি", font=lf, fill=WHITE, anchor="mm")

        # Measure bottom layout from bottom upward for exact breathing room
        bottom_margin = 52
        credit_font = font_regular(21)
        credit_lines = _wrap_truncate(CREDIT_LINE, credit_font, W - 210, max_lines=2)
        credit_h = len(credit_lines) * 30
        footer_top = H - bottom_margin - credit_h - 46

        # Hairline gold divider above footer
        d.rectangle((56, footer_top - 18, W - 56, footer_top - 16), fill=(168, 138, 62))

        # Source line: strictly 'বাংলার ভয়েস' (or cleaned non-desk source)
        src_clean = clean_source_label(source_name)
        sf = font(23)
        d.text((56, footer_top + 10), src_clean, font=sf, fill=WHITE, anchor="lm")

        # Readable mobile-friendly attribution line
        for i, line in enumerate(credit_lines):
            d.text((56, footer_top + 42 + i * 30), line, font=credit_font, fill=(226, 232, 240), anchor="lm")

        # Bottom-right circular monogram seal: strictly 'ব'
        mono_cx, mono_cy, mono_r = W - 88, footer_top + 38, 34
        d.ellipse((mono_cx - mono_r, mono_cy - mono_r, mono_cx + mono_r, mono_cy + mono_r), fill=(10, 16, 28), outline=GOLD, width=2)
        d.ellipse((mono_cx - mono_r + 5, mono_cy - mono_r + 5, mono_cx + mono_r - 5, mono_cy + mono_r - 5), outline=(140, 118, 56), width=1)
        d.text((mono_cx, mono_cy - 1), MONOGRAM_CHAR, font=font(34), fill=(243, 217, 126), anchor="mm")

        # Enhanced luxury CTA bar: crisp geometric vector arrow avoids U+2192 tofu boxes
        cta_y = footer_top - 84
        cta_font = font(24)
        cta_label = CTA_LABEL_BN
        text_w = int(cta_font.getlength(cta_label))
        cta_w = text_w + 84
        d.rectangle((56, cta_y, 56 + cta_w, cta_y + 50), fill=(229, 193, 88))
        d.rectangle((56, cta_y, 62, cta_y + 50), fill=CRIMSON)
        d.text((78, cta_y + 25), cta_label, font=cta_font, fill=(7, 11, 20), anchor="lm")
        ax, ay = 56 + cta_w - 28, cta_y + 25
        d.ellipse((ax - 13, ay - 13, ax + 13, ay + 13), fill=(7, 11, 20))
        d.line((ax - 6, ay, ax + 5, ay), fill=(246, 222, 138), width=2)
        d.polygon([(ax + 1, ay - 5), (ax + 7, ay), (ax + 1, ay + 5)], fill=(246, 222, 138))

        dom_font = latin_font(22)
        d.text((56 + cta_w + 26, cta_y + 25), DOMAIN, font=dom_font, fill=(241, 245, 249), anchor="lm")

        # Headline (dynamically scaled bold Bengali typography)
        lines = None
        hf = None
        chosen_size = 40
        for size in range(62, 34, -4):
            trial_font = font(size)
            wrapped = _wrap(headline, trial_font, W - 120, max_lines=3)
            if wrapped:
                lines, hf, chosen_size = wrapped, trial_font, size
                break
        if not lines:
            chosen_size = 36
            hf = font(chosen_size)
            lines = _wrap_truncate(headline, hf, W - 120, max_lines=3)

        line_h = int(chosen_size * 1.38)
        headline_top = cta_y - 28 - len(lines) * line_h
        for i, line in enumerate(lines):
            # Subtle crisp shadow for maximum legibility
            d.text((58, headline_top + i * line_h + 3), line, font=hf, fill=(0, 0, 0))
            d.text((56, headline_top + i * line_h), line, font=hf, fill=WHITE)

        # Eyebrow metadata row: optional BREAKING + dynamic Category
        chip_y = headline_top - 58
        cx = 56
        if is_breaking:
            bf = latin_font(20)
            bw = int(bf.getlength("BREAKING")) + 46
            d.rectangle((cx, chip_y, cx + bw, chip_y + 40), fill=CRIMSON)
            d.ellipse((cx + 12, chip_y + 15, cx + 22, chip_y + 25), fill=WHITE)
            d.text((cx + 30 + (bw - 42) // 2, chip_y + 20), "BREAKING", font=bf, fill=WHITE, anchor="mm")
            cx += bw + 14

        if category_label:
            cf = font(22)
            cw = int(cf.getlength(category_label)) + 36
            d.rectangle((cx, chip_y, cx + cw, chip_y + 40), fill=(11, 16, 28), outline=(196, 168, 84), width=1)
            d.rectangle((cx, chip_y, cx + 4, chip_y + 40), fill=GOLD)
            d.text((cx + cw // 2 + 2, chip_y + 20), category_label, font=cf, fill=WHITE, anchor="mm")

        # Bottom crimson hairline completes the editorial frame
        d.rectangle((0, H - 6, W, H), fill=CRIMSON)

        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=93, optimize=True)
        return buf.getvalue()
    finally:
        img.close()
        gc.collect()
