"""Headless HTML-to-Image luxury editorial card renderer for Banglar Voice.

Renders locked 1080x1350 HTML/CSS templates (NYT-inspired serif gradient overlay,
4px-divided split-screen collage, warm solid-canvas cutout/quiz) via Playwright
Chromium at deviceScaleFactor=2, uploads to Cloudflare R2 or Supabase Storage for
clean public HTTPS ingestion by Meta Graph API, and transparently falls back to
Pillow (`brand.photocard`) on low-RAM 512 MB Render fallback containers.

Security:
  - Strict html.escape() on every injected text field.
  - Strict SSRF guard: allows only public HTTPS image URLs or safe raster data URIs.
  - Never hardcodes API keys or credentials; reads R2/Supabase vars from environment.
"""
import base64
import datetime as dt
import gc
import html
import ipaddress
import logging
import os
import re
import urllib.parse
import urllib.request
from pathlib import Path

import brand

log = logging.getLogger("editorial_card")
BDT = dt.timezone(dt.timedelta(hours=6))
TEMPLATES_DIR = Path(__file__).with_name("templates")
VALID_TEMPLATES = ("overlay-single", "split-collage", "solid-quiz")
VALID_BG_COLORS = ("#0A0F1A", "#0B132B", "#EFEAE1", "#DCE7EE", "#F4DFD0", "#F2D96B")
QUIZ_RE = re.compile(r"\bquiz\b|কুইজ|চিনতে পারেন|কোনটি সঠিক|পোল\b", re.I)
SAFE_DATA_URI_RE = re.compile(r"^data:image/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$")

CATEGORY_BN = {
    "national": "জাতীয়",
    "bangladesh": "বাংলাদেশ",
    "international": "আন্তর্জাতিক",
    "world": "আন্তর্জাতিক",
    "global": "আন্তর্জাতিক",
    "economy": "অর্থনীতি",
    "business": "অর্থনীতি",
    "finance": "অর্থনীতি",
    "trade": "অর্থনীতি",
    "politics": "রাজনীতি",
    "political": "রাজনীতি",
    "election": "রাজনীতি",
    "sports": "খেলাধুলা",
    "sport": "খেলাধুলা",
    "cricket": "খেলাধুলা",
    "football": "খেলাধুলা",
    "technology": "প্রযুক্তি",
    "tech": "প্রযুক্তি",
    "ai": "প্রযুক্তি",
    "digital": "প্রযুক্তি",
    "science": "বিজ্ঞান",
    "entertainment": "বিনোদন",
    "culture": "বিনোদন",
    "cinema": "বিনোদন",
    "showbiz": "বিনোদন",
    "health": "স্বাস্থ্য",
    "medical": "স্বাস্থ্য",
    "education": "শিক্ষা",
    "climate": "পরিবেশ",
    "environment": "পরিবেশ",
    "city": "মহানগর",
    "dhaka": "মহানগর",
    "metro": "মহানগর",
    "law": "আইন ও অপরাধ",
    "crime": "আইন ও অপরাধ",
    "court": "আইন ও অপরাধ",
    "opinion": "মতামত",
    "editorial": "মতামত",
    "lifestyle": "জীবনযাপন",
    "quiz": "কুইজ",
    "poll": "পোল",
}

_CATEGORY_KEYWORD_RULES = (
    ("খেলাধুলা", re.compile(r"ক্রিকেট|ফুটবল|ম্যাচ|গোল|উইকেট|সেঞ্চুরি|টুর্নামেন্ট|বিশ্বকাপ|বিপিএল|ফিফা|আইসিসি|খেলোয়াড়|খেলাধুলা|অলিম্পিক|cricket|football|soccer|fifa|icc|tournament|world cup|match|goal|wicket|olympic", re.I)),
    ("প্রযুক্তি", re.compile(r"প্রযুক্তি|কৃত্রিম বুদ্ধিমত্তা|এআই|ডিজিটাল|সফটওয়্যার|অ্যাপ|স্মার্টফোন|ইন্টারনেট|সাইবার|ডেটা|রোবট|সেমিকন্ডাক্টর|স্যাটেলাইট|স্টার্টআপ|চিপ|\bai\b|tech|technology|digital|software|cyber|smartphone|internet|robot|semiconductor|satellite|startup", re.I)),
    ("অর্থনীতি", re.compile(r"অর্থনীতি|অর্থনৈতিক|বাজেট|রপ্তানি|আমদানি|রেমিট্যান্স|ব্যাংক|মুদ্রাস্ফীতি|ডলার|শেয়ারবাজার|বিনিয়োগ|বাণিজ্য|শুল্ক|জিডিপি|রাজস্ব|আইএমএফ|বিশ্বব্যাংক|economy|economic|bank|export|import|remittance|inflation|gdp|trade|market|stock|investment|budget|imf|tariff", re.I)),
    ("রাজনীতি", re.compile(r"রাজনীতি|রাজনৈতিক|নির্বাচন|সংসদ|মন্ত্রণালয়|সরকার|প্রধানমন্ত্রী|রাষ্ট্রপতি|বিএনপি|আওয়ামী|জামায়াত|দলীয়|অধিবেশন|ভোট|সংবিধান|ক্যাবিনেট|politics|political|election|parliament|government|minister|president|prime minister|vote|ballot|coalition", re.I)),
    ("আন্তর্জাতিক", re.compile(r"আন্তর্জাতিক|জাতিসংঘ|যুক্তরাষ্ট্র|চীন|ভারত|পাকিস্তান|রাশিয়া|ইউক্রেন|ইসরায়েল|ফিলিস্তিন|গাজা|ইরান|ইউরোপ|মধ্যপ্রাচ্য|কূটনীতি|যুদ্ধ|যুদ্ধবিরতি|সম্মেলন|ট্রাম্প|হোয়াইট হাউস|international|united nations|\bun\b|usa|china|india|russia|ukraine|israel|gaza|iran|europe|diplomacy|summit|war|ceasefire", re.I)),
    ("বিনোদন", re.compile(r"বিনোদন|সিনেমা|চলচ্চিত্র|অভিনেত্রী|অভিনেতা|নাটক|গান|সংগীত|কনসার্ট|অস্কার|বলিউড|হলিউড|ওটিটি|শিল্পী|entertainment|cinema|movie|film|actor|actress|concert|music|oscar|bollywood|hollywood", re.I)),
    ("স্বাস্থ্য", re.compile(r"স্বাস্থ্য|হাসপাতাল|চিকিৎসা|ডেঙ্গু|ভ্যাকসিন|টিকা|রোগ|চিকিৎসক|ওষুধ|করোনা|ভাইরাস|health|hospital|medical|vaccine|doctor|disease|dengue|virus|clinic", re.I)),
    ("শিক্ষা", re.compile(r"শিক্ষা|বিশ্ববিদ্যালয়|স্কুল|কলেজ|পরীক্ষা|শিক্ষার্থী|বৃত্তি|পাঠ্যবই|ভর্তি|education|university|school|college|exam|student|scholarship", re.I)),
    ("পরিবেশ", re.compile(r"জলবায়ু|পরিবেশ|বন্যা|ঘূর্ণিঝড়|তাপপ্রবাহ|বৃষ্টিপাত|দূষণ|কার্বন|নদী|climate|environment|flood|cyclone|heatwave|pollution|rainfall", re.I)),
    ("আইন ও অপরাধ", re.compile(r"আদালত|বিচার|মামলা|গ্রেপ্তার|পুলিশ|র‍্যাব|আইন|কারাদণ্ড|হত্যা|তদন্ত|অভিযান|court|verdict|arrest|police|crime|murder|trial|lawsuit", re.I)),
    ("জাতীয়", re.compile(r"বাংলাদেশ|ঢাকা|চট্টগ্রাম|সিলেট|রাজশাহী|খুলনা|বরিশাল|রংপুর|ময়মনসিংহ|মেট্রোরেল|বন্দর|গণমাধ্যম|সাংবাদিক|জাতীয়|bangladesh|dhaka|chattogram|chittagong|national", re.I)),
)


def resolve_category_bn(article, explicit_label=""):
    """Accurately map an article's true topic/criteria to a Bangla category label."""
    if explicit_label and str(explicit_label).strip() not in ("", "সর্বশেষ", "general", "latest"):
        key_low = str(explicit_label).strip().lower()
        return CATEGORY_BN.get(key_low, str(explicit_label).strip())

    art = article or {}
    raw_key = str(art.get("category_key") or art.get("category") or art.get("section") or "").strip().lower()
    raw_bn = str(art.get("category_bn") or "").strip()
    if raw_bn and raw_bn not in ("সর্বশেষ", "general", "latest"):
        if raw_bn == "খেলা":
            return "খেলাধুলা"
        if raw_bn != "জাতীয়":
            return raw_bn

    combined_text = " ".join(
        str(art.get(k) or "")
        for k in ("title_bn", "title_en", "excerpt_bn", "slug")
    )

    # Strong keyword inference when key is missing, generic, or defaulted to 'national'
    if not raw_key or raw_key in ("general", "latest", "news", "all", "সর্বশেষ", "national", "bangladesh"):
        for label, rx in _CATEGORY_KEYWORD_RULES:
            if label == "জাতীয়":
                continue
            if rx.search(combined_text):
                return label

    if raw_key in CATEGORY_BN:
        return CATEGORY_BN[raw_key]

    # Check if raw_key contains a known tag keyword
    for key_alias, label in CATEGORY_BN.items():
        if key_alias in raw_key:
            return label

    for label, rx in _CATEGORY_KEYWORD_RULES:
        if rx.search(combined_text):
            return label

    return "জাতীয়"


def parse_bdt_datetime(when=None):
    """Parse datetime or ISO 8601 timestamp string into BDT (UTC+6); defaults to current BDT time."""
    if isinstance(when, dt.datetime):
        if when.tzinfo is None:
            return when.replace(tzinfo=dt.timezone.utc).astimezone(BDT)
        return when.astimezone(BDT)
    if isinstance(when, str) and when.strip():
        raw = when.strip().replace("Z", "+00:00")
        try:
            parsed = dt.datetime.fromisoformat(raw)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=dt.timezone.utc)
            return parsed.astimezone(BDT)
        except ValueError:
            pass
    return dt.datetime.now(BDT)


def format_bdt_timestamp(when=None):
    ts = parse_bdt_datetime(when)
    months = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split()
    return f"{ts.day:02d} {months[ts.month - 1]} {ts.year} | {ts:%H:%M} BDT"


def upgrade_high_res_photo_url(url):
    """Upgrade known news CDN image URLs to high-resolution versions for crisp 1080x1350 cards."""
    if not isinstance(url, str):
        return ""
    cleaned = url.strip().replace("&amp;", "&")
    if not cleaned.startswith("https://"):
        return cleaned
    try:
        parsed = urllib.parse.urlparse(cleaned)
        host = (parsed.hostname or "").lower()
        qs = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
        if host == "media.prothomalo.com":
            qs["auto"] = ["format,compress"]
            qs["fmt"] = ["webp"]
            qs["w"] = ["1280"]
            qs["q"] = ["88"]
            for drop in ("overlay", "overlay_position", "overlay_width_pct", "ogImage"):
                qs.pop(drop, None)
            return urllib.parse.urlunparse(parsed._replace(query=urllib.parse.urlencode(qs, doseq=True)))
        if host == "ichef.bbci.co.uk":
            new_path = re.sub(r"/ace/branded_news/\d+/", "/ace/standard/1280/", parsed.path, flags=re.I)
            new_path = re.sub(r"/news/\d+/", "/ace/standard/1280/", new_path, flags=re.I)
            new_path = re.sub(r"/ace/standard/\d+/", "/ace/standard/1280/", new_path, flags=re.I)
            return urllib.parse.urlunparse(parsed._replace(path=new_path))
        if (host == "aljazeera.com" or host.endswith(".aljazeera.com")) and "/wp-content/uploads/" in parsed.path:
            qs["resize"] = ["1280,1600"]
            qs["quality"] = ["88"]
            qs["strip"] = ["all"]
            return urllib.parse.urlunparse(parsed._replace(query=urllib.parse.urlencode(qs, doseq=True)))
    except Exception:
        return cleaned
    return cleaned


def _env(name, default=""):
    return os.environ.get(name, default).strip()


def is_safe_image_src(url):
    if not isinstance(url, str):
        return False
    u = url.strip()
    if not u:
        return False
    if SAFE_DATA_URI_RE.match(u):
        return True
    if not u.startswith("https://"):
        return False
    try:
        parsed = urllib.parse.urlparse(u)
        host = (parsed.hostname or "").lower()
    except Exception:
        return False
    if not host or host in ("localhost", "127.0.0.1", "::1") or host.endswith((".local", ".internal")):
        return False
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            return False
    except ValueError:
        pass
    if re.search(r"\.(svg|pdf|tiff?)(?:\?|$)", parsed.path, re.I):
        return False
    return True


def choose_template(article, image_urls, forced_template=""):
    if forced_template in VALID_TEMPLATES:
        return forced_template
    explicit = str((article or {}).get("card_template") or "").strip().lower()
    if explicit in VALID_TEMPLATES:
        return explicit
    title = str((article or {}).get("title_bn") or "")
    cat = str((article or {}).get("category_key") or "").lower()
    if cat in ("quiz", "poll") or QUIZ_RE.search(title):
        return "solid-quiz"
    safe_urls = [u for u in (image_urls or []) if is_safe_image_src(u)]
    if len(safe_urls) >= 2:
        return "split-collage"
    return "overlay-single"


def maybe_remove_background(raw_bytes):
    """Optional zero-cost local background removal via `rembg` when ENABLE_REMBG=true."""
    if _env("ENABLE_REMBG", "false").lower() != "true":
        return None
    try:
        from rembg import remove  # optional heavy dep; skipped unless explicitly installed
        cutout_png = remove(raw_bytes)
        if cutout_png and len(cutout_png) > 1024:
            return "data:image/png;base64," + base64.b64encode(cutout_png).decode("ascii")
    except Exception as e:
        log.warning("rembg cutout skipped: %s", str(e)[:140])
    return None


def _esc(text):
    return html.escape(str(text or "").strip(), quote=True)


def _editorial_fallback_svg(bg_color="#0A0F1A"):
    """Refined architectural obsidian fallback canvas (never flat garish yellow)."""
    base = bg_color if bg_color in ("#0A0F1A", "#0B132B") else "#0A0F1A"
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">'
        '<defs>'
        f'<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">'
        f'<stop offset="0%" stop-color="#131C30"/><stop offset="55%" stop-color="{base}"/>'
        '<stop offset="100%" stop-color="#05080F"/></linearGradient>'
        '<radialGradient id="glow" cx="50%" cy="38%" r="52%">'
        '<stop offset="0%" stop-color="#D4AF37" stop-opacity="0.16"/>'
        '<stop offset="100%" stop-color="#05080F" stop-opacity="0"/></radialGradient>'
        '<pattern id="grid" width="72" height="72" patternUnits="userSpaceOnUse">'
        '<path d="M 72 0 L 0 0 0 72" fill="none" stroke="#FFFFFF" stroke-opacity="0.045" stroke-width="1"/>'
        '</pattern>'
        '</defs>'
        '<rect width="1080" height="1350" fill="url(#bg)"/>'
        '<rect width="1080" height="1350" fill="url(#grid)"/>'
        '<rect width="1080" height="1350" fill="url(#glow)"/>'
        '<circle cx="540" cy="495" r="210" fill="none" stroke="#D4AF37" stroke-opacity="0.22" stroke-width="2"/>'
        '<circle cx="540" cy="495" r="186" fill="none" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>'
        '<text x="540" y="570" text-anchor="middle" font-family="Noto Serif Bengali, serif" '
        'font-size="220" font-weight="700" fill="#D4AF37" fill-opacity="0.16">ব</text>'
        '</svg>'
    )
    return "data:image/svg+xml;base64," + base64.b64encode(svg.encode("utf-8")).decode("ascii")


def build_template_html(
    template_name,
    headline,
    image_urls,
    category_label="",
    source_name="",
    illustrative=False,
    is_breaking=False,
    bg_color="#0A0F1A",
    cutouts_mode=False,
    timestamp_bdt="",
):
    name = template_name if template_name in VALID_TEMPLATES else "overlay-single"
    tpl_path = TEMPLATES_DIR / f"{name}.html"
    tpl = tpl_path.read_text(encoding="utf-8")

    safe_urls = [
        upgrade_high_res_photo_url(u.strip())
        for u in (image_urls or [])
        if is_safe_image_src(u)
    ]
    if not safe_urls:
        safe_urls = [_editorial_fallback_svg(bg_color)]

    source_line = brand.clean_source_label(source_name)
    footer_meta = (
        f"প্রতীকী ছবি · {brand.CTA_LABEL_BN}"
        if illustrative
        else brand.CTA_LABEL_BN
    )
    safe_bg = bg_color if bg_color in VALID_BG_COLORS else "#EFEAE1"
    if name == "solid-quiz" and safe_bg in ("#0A0F1A", "#0B132B"):
        safe_bg = "#EFEAE1"
    ts_label = str(timestamp_bdt or "").strip() or format_bdt_timestamp()

    replacements = {
        "{{HEADLINE}}": _esc(headline),
        "{{MASTHEAD}}": _esc(brand.MASTHEAD),
        "{{MASTHEAD_SUB}}": _esc(brand.MASTHEAD_SUB),
        "{{CATEGORY}}": _esc(category_label),
        "{{CATEGORY_DISPLAY}}": "inline-flex" if category_label else "none",
        "{{BREAKING_DISPLAY}}": "inline-flex" if is_breaking else "none",
        "{{SYMBOLIC_DISPLAY}}": "inline-flex" if illustrative else "none",
        "{{TIMESTAMP_BDT}}": _esc(ts_label),
        "{{SOURCE_LINE}}": _esc(source_line),
        "{{CTA_TEXT}}": _esc(brand.CTA_LABEL_BN),
        "{{DOMAIN}}": _esc(brand.DOMAIN),
        "{{MONOGRAM}}": _esc(brand.MONOGRAM_CHAR),
        "{{CREDIT_LINE}}": _esc(brand.CREDIT_LINE),
        "{{IMAGE_URL}}": _esc(safe_urls[0]),
        "{{BG_COLOR}}": safe_bg,
        "{{FOOTER_META}}": _esc(footer_meta),
    }

    if name == "split-collage":
        slices = safe_urls[:3]
        if len(slices) == 1:
            slices = slices * 2
        slices_html = "\n".join(
            f'<div class="slice"><img src="{_esc(u)}" alt="" /></div>' for u in slices
        )
        replacements["{{SLICES_HTML}}"] = slices_html
    elif name == "solid-quiz":
        cls = "cutout-item" if cutouts_mode else "framed-item"
        cutouts_html = "\n".join(
            f'<img class="{cls}" src="{_esc(u)}" alt="" />' for u in safe_urls[:5]
        )
        replacements["{{CUTOUTS_HTML}}"] = cutouts_html

    for token, value in replacements.items():
        tpl = tpl.replace(token, value)
    return tpl


def playwright_available():
    if _env("ENABLE_EDITORIAL_HTML", "true").lower() != "true":
        return False
    try:
        import playwright.sync_api  # noqa: F401
        return True
    except ImportError:
        return False


def render_html_to_png(html_content, width=1080, height=1350, device_scale_factor=2, timeout_ms=25000):
    """Render HTML string in headless Chromium at retina DPI (default 2160x2700 PNG bytes)."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--disable-extensions"],
        )
        try:
            context = browser.new_context(
                viewport={"width": int(width), "height": int(height)},
                device_scale_factor=int(device_scale_factor),
            )
            page = context.new_page()
            # Block local file reads and non-HTTPS resources (allow safe data: URIs).
            page.route(
                "**/*",
                lambda route: route.continue_()
                if route.request.url.startswith(("https://", "data:"))
                else route.abort(),
            )
            page.set_content(html_content, wait_until="networkidle", timeout=timeout_ms)
            page.evaluate("() => document.fonts ? document.fonts.ready : Promise.resolve()")
            # Small settle frame ensures dynamic font-scaler layout completes before screenshot.
            page.wait_for_timeout(120)
            png_bytes = page.screenshot(type="png", full_page=False)
            context.close()
            return png_bytes
        finally:
            browser.close()
            gc.collect()


def upload_card_to_public_storage(img_bytes, filename, content_type="image/png"):
    """Upload rendered card PNG to Cloudflare R2 (preferred) or Supabase Storage; returns public HTTPS URL or None."""
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "-", filename).strip("-") or f"card-{int(dt.datetime.now().timestamp())}.png"
    object_key = f"editorial-cards/{safe_name}"

    # 1. Cloudflare R2 (S3-compatible) when configured + boto3 available
    s3_endpoint = _env("S3_ENDPOINT")
    s3_bucket = _env("S3_BUCKET")
    s3_key = _env("S3_ACCESS_KEY_ID")
    s3_secret = _env("S3_SECRET_ACCESS_KEY")
    public_base = _env("STORAGE_PUBLIC_BASE_URL").rstrip("/")
    if s3_endpoint and s3_bucket and s3_key and s3_secret and public_base.startswith("https://"):
        try:
            import boto3
            client = boto3.client(
                "s3",
                endpoint_url=s3_endpoint,
                aws_access_key_id=s3_key,
                aws_secret_access_key=s3_secret,
                region_name=_env("S3_REGION", "auto"),
            )
            client.put_object(
                Bucket=s3_bucket,
                Key=object_key,
                Body=img_bytes,
                ContentType=content_type,
                CacheControl="public, max-age=31536000, immutable",
            )
            return f"{public_base}/{object_key}"
        except Exception as e:
            log.warning("R2 upload skipped, trying Supabase Storage: %s", str(e)[:160])

    # 2. Supabase Storage public bucket (zero extra service cost!)
    supa_url = _env("SUPABASE_URL").rstrip("/")
    supa_key = _env("SUPABASE_SERVICE_ROLE_KEY")
    bucket = _env("SUPABASE_STORAGE_BUCKET", "banglar-voice-media")
    if supa_url.startswith("https://") and supa_key and bucket:
        try:
            upload_url = f"{supa_url}/storage/v1/object/{urllib.parse.quote(bucket)}/{object_key}"
            req = urllib.request.Request(
                upload_url,
                data=img_bytes,
                method="POST",
                headers={
                    "apikey": supa_key,
                    "Authorization": f"Bearer {supa_key}",
                    "Content-Type": content_type,
                    "x-upsert": "true",
                    "Cache-Control": "public, max-age=31536000, immutable",
                },
            )
            with urllib.request.urlopen(req, timeout=30) as r:
                if 200 <= r.status < 300:
                    return f"{supa_url}/storage/v1/object/public/{urllib.parse.quote(bucket)}/{object_key}"
        except Exception as e:
            log.warning("Supabase Storage upload skipped: %s", str(e)[:160])

    return None


def render_editorial_card(
    article,
    headline,
    image_urls,
    category_label="",
    source_name="",
    illustrative=False,
    forced_template="",
    bg_color="#0A0F1A",
    timestamp_bdt="",
    upload_to_storage=True,
):
    """Render luxury editorial card via Playwright HTML->PNG (2x DPR).
    Returns dict: {"bytes", "content_type", "filename", "template", "public_url"} or None if Playwright unavailable."""
    if not playwright_available():
        return None
    art = article or {}
    template_name = choose_template(art, image_urls, forced_template=forced_template)
    resolved_cat = resolve_category_bn(art, category_label)
    resolved_ts = str(timestamp_bdt or "").strip() or format_bdt_timestamp(
        art.get("published_at") or art.get("created_at")
    )
    resolved_source = brand.clean_source_label(source_name or art.get("source_name") or "")
    html_doc = build_template_html(
        template_name=template_name,
        headline=headline,
        image_urls=image_urls,
        category_label=resolved_cat,
        source_name=resolved_source,
        illustrative=illustrative,
        is_breaking=bool(art.get("is_breaking")),
        bg_color=bg_color,
        timestamp_bdt=resolved_ts,
    )
    png_bytes = render_html_to_png(html_doc, width=1080, height=1350, device_scale_factor=2)
    slug_safe = re.sub(r"[^A-Za-z0-9-]+", "-", str(art.get("slug") or art.get("id") or "card"))[:60].strip("-")
    filename = f"{slug_safe}-{template_name}.png"
    public_url = upload_card_to_public_storage(png_bytes, filename, content_type="image/png") if upload_to_storage else None
    return {
        "bytes": png_bytes,
        "content_type": "image/png",
        "filename": filename,
        "template": template_name,
        "public_url": public_url,
    }
