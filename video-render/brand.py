"""Brand rendering for bv-video-renderer: channel bug, ticker, outro card, photocard.
Needs: Pillow (with libraqm), requests. Set BV_FONT to the Bengali bold .ttf."""
import io, logging, os, re
from datetime import datetime, timezone, timedelta
import requests
from PIL import Image, ImageDraw, ImageFont, ImageOps, features

log = logging.getLogger("brand")
RED, NAVY, WHITE = (217, 33, 45), (12, 21, 48), (255, 255, 255)
UA = "Mozilla/5.0 (compatible; BanglarVoiceBot/1.0; +https://banglarvoice24news.com)"
TICKER = (
    "এআই প্রযুক্তিতে বাংলাদেশের প্রথম ২৪/৭ পূর্ণাঙ্গ ডিজিটাল গণমাধ্যম 'বাংলার ভয়েস'-এর "
    "পরীক্ষামূলক সম্প্রচার চলছে। শীঘ্রই আনুষ্ঠানিক আত্মপ্রকাশ! আপনার মূল্যবান মতামত ও পরামর্শ পাঠান: "
    "Info@banglarvoice24news.com"
)
OUTRO_TTS = "বিস্তারিত জানতে ভিজিট করুন বাংলার ভয়েস ওয়েবসাইট"

# Noto Sans Bengali has no Latin letters: draw Latin runs with Noto Sans, on the same baseline.
LATIN = re.compile(r"([A-Za-z@][A-Za-z0-9@.:/_\-]*)")
LATIN_FONT = os.environ.get("BV_LATIN_FONT", "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf")
_text, _length = ImageDraw.ImageDraw.text, ImageFont.FreeTypeFont.getlength


def _runs(text, f):
    latin = ImageFont.truetype(LATIN_FONT, f.size)
    return [(part, latin if i % 2 else f) for i, part in enumerate(LATIN.split(text)) if part]


def _mixed(text, f):
    return (isinstance(text, str) and isinstance(f, ImageFont.FreeTypeFont) and f.path != LATIN_FONT
            and LATIN.search(text) is not None)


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
    path = os.environ.get("BV_FONT", "")
    if not os.path.isfile(path):
        raise RuntimeError(f"BV_FONT not found: {path!r}")
    if not features.check("raqm"):
        raise RuntimeError("Pillow lacks libraqm: Bengali conjuncts would break")
    f = ImageFont.truetype(path, size, layout_engine=ImageFont.Layout.RAQM)
    a, b = f.getmask("\u09ac"), f.getmask("\U0010FFFD")  # Bengali letter vs missing glyph
    if (a.size, bytes(a)) == (b.size, bytes(b)):
        raise RuntimeError(f"BV_FONT has no Bengali glyphs: {path}")
    return f

def channel_bug(out, now=None):
    """Transparent PNG for the video's top-right corner (1920x1080 frame)."""
    now = now or datetime.now(timezone(timedelta(hours=6)))
    img = Image.new("RGBA", (360, 190))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, 359, 138), 14, fill=NAVY + (235,))
    d.text((180, 40), "বাংলার ভয়েস", font=font(44), fill=WHITE, anchor="mm")
    d.rounded_rectangle((95, 76, 265, 128), 26, fill=RED)
    d.text((180, 102), "২৪ নিউজ", font=font(30), fill=WHITE, anchor="mm")
    months = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split()
    stamp = f"{now.day:02d} {months[now.month-1]} {now.year} | {now:%H:%M} BDT"
    d.rounded_rectangle((0, 146, 359, 189), 8, fill=(0, 0, 0, 180))
    d.text((180, 167), stamp, font=font(24), fill=WHITE, anchor="mm")
    img.save(out)
    return out

def ticker_strip(out, height=60):
    """Wide PNG of the platform intro; scroll it with overlay x='W-mod(t*140,W+w)'."""
    f = font(32)
    img = Image.new("RGBA", (int(f.getlength(TICKER)) + 80, height), NAVY + (255,))
    ImageDraw.Draw(img).text((40, height // 2), TICKER, font=f, fill=WHITE, anchor="lm")
    img.save(out)
    return out

def outro_card(out):
    """Closing card (1920x1080 PNG)."""
    img = Image.new("RGB", (1920, 1080), NAVY)
    d = ImageDraw.Draw(img)
    d.rectangle((760, 610, 1160, 618), fill=RED)
    for y, text, size in ((470, "বাংলার ভয়েস | BANGLAR VOICE", 88),
                          (710, "https://banglarvoice24news.com", 52),
                          (800, "Info@banglarvoice24news.com", 46)):
        d.text((960, y), text, font=font(size), fill=WHITE, anchor="mm")
    img.save(out)
    return out

def _download(url):
    r = requests.get(url, headers={"User-Agent": UA, "Accept": "image/*"}, timeout=20)
    r.raise_for_status()
    img = Image.open(io.BytesIO(r.content)).convert("RGB")
    if min(img.size) < 300:
        raise ValueError("image too small")
    return img

def news_photo(url, rights_verified, category, fallback_dir="assets/fallback"):
    """Verified source photo, else our own category picture, else a plain brand card. Never a stock search."""
    if url and rights_verified:
        try:
            return _download(url), False
        except Exception as e:
            log.warning("source image failed: %s", e)
    for name in (category or "general", "general"):
        path = os.path.join(fallback_dir, f"{name}.jpg")
        if os.path.isfile(path):
            return Image.open(path).convert("RGB"), True
    card = Image.new("RGB", (1080, 810), NAVY)
    d = ImageDraw.Draw(card)
    d.text((540, 360), "বাংলার ভয়েস", font=font(96), fill=WHITE, anchor="mm")
    d.rectangle((420, 450, 660, 460), fill=RED)
    return card, False

def _wrap(text, f, width, max_lines=3):
    lines = [""]
    for word in text.split():
        trial = f"{lines[-1]} {word}".strip()
        if f.getlength(trial) <= width or not lines[-1]:
            lines[-1] = trial
        else:
            lines.append(word)
    return lines if len(lines) <= max_lines else None

def photocard(headline, photo, illustrative=False):
    """1080x1350 JPEG bytes: photo on top 60%, gradient, badge, headline, footer."""
    W, H, PH = 1080, 1350, 810
    img = Image.new("RGB", (W, H), NAVY)
    img.paste(ImageOps.fit(photo, (W, PH)), (0, 0))
    grad = Image.new("L", (1, 300))
    grad.putdata([int(255 * (i / 299) ** 1.4) for i in range(300)])
    img.paste(Image.new("RGB", (W, 300), NAVY), (0, PH - 300), grad.resize((W, 300)))
    d = ImageDraw.Draw(img)
    f = font(36)
    d.rounded_rectangle((36, 36, 76 + f.getlength("বাংলার ভয়েস ২৪"), 110), 10, fill=RED)
    d.text((56, 73), "বাংলার ভয়েস ২৪", font=f, fill=WHITE, anchor="lm")
    if illustrative:
        d.text(
            (W - 36, 73), "প্রতীকী ছবি", font=font(28), fill=WHITE,
            anchor="rm", stroke_width=2, stroke_fill=(0, 0, 0)
        )
    for size in range(68, 35, -4):
        hf = font(size)
        lines = _wrap(headline, hf, W - 120)
        if lines:
            break
    else:
        raise ValueError("headline too long for photocard")
    d.rectangle((60, 835, 180, 843), fill=RED)
    for i, line in enumerate(lines):
        d.text((60, 880 + i * int(size * 1.45)), line, font=hf, fill=WHITE)
    d.rectangle((0, H - 100, W, H), fill=(5, 10, 28))
    d.text((W // 2, H - 50), "banglarvoice24news.com | বিস্তারিত কমেন্টে", font=font(32), fill=WHITE, anchor="mm")
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=92)
    return buf.getvalue()
