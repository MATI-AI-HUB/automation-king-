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
VALID_BG_COLORS = ("#F2D96B", "#EFEAE1", "#DCE7EE", "#F4DFD0", "#0B132B")
QUIZ_RE = re.compile(r"\bquiz\b|কুইজ|চিনতে পারেন|কোনটি সঠিক|পোল\b", re.I)
SAFE_DATA_URI_RE = re.compile(r"^data:image/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$")


def format_bdt_timestamp(when=None):
    ts = when.astimezone(BDT) if isinstance(when, dt.datetime) else dt.datetime.now(BDT)
    return ts.strftime("%d %b %Y | %H:%M BDT").upper()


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


def build_template_html(
    template_name,
    headline,
    image_urls,
    category_label="",
    source_name="",
    illustrative=False,
    is_breaking=False,
    bg_color="#F2D96B",
    cutouts_mode=False,
    timestamp_bdt="",
):
    name = template_name if template_name in VALID_TEMPLATES else "overlay-single"
    tpl_path = TEMPLATES_DIR / f"{name}.html"
    tpl = tpl_path.read_text(encoding="utf-8")

    safe_urls = [u.strip() for u in (image_urls or []) if is_safe_image_src(u)]
    if not safe_urls:
        # Solid editorial fallback canvas (never leaks broken <img> icon or unsafe URL).
        safe_bg = bg_color if bg_color in VALID_BG_COLORS else "#0B132B"
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350">'
            f'<rect width="1080" height="1350" fill="{safe_bg}"/></svg>'
        )
        safe_urls = ["data:image/svg+xml;base64," + base64.b64encode(svg.encode("utf-8")).decode("ascii")]

    source_line = f"সূত্র: {source_name[:42]}" if source_name else "বাংলার ভয়েস ডেস্ক"
    footer_meta = "প্রতীকী ছবি · বিস্তারিত প্রথম কমেন্টে" if illustrative else "বিস্তারিত প্রথম কমেন্টে"
    safe_bg = bg_color if bg_color in VALID_BG_COLORS else "#F2D96B"
    ts_label = str(timestamp_bdt or "").strip() or format_bdt_timestamp()

    replacements = {
        "{{HEADLINE}}": _esc(headline),
        "{{CATEGORY}}": _esc(category_label),
        "{{CATEGORY_DISPLAY}}": "inline-block" if category_label else "none",
        "{{BREAKING_DISPLAY}}": "inline-block" if is_breaking else "none",
        "{{SYMBOLIC_DISPLAY}}": "inline-block" if illustrative else "none",
        "{{TIMESTAMP_BDT}}": _esc(ts_label),
        "{{SOURCE_LINE}}": _esc(source_line),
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
    bg_color="#F2D96B",
    timestamp_bdt="",
    upload_to_storage=True,
):
    """Render luxury editorial card via Playwright HTML->PNG (2x DPR).
    Returns dict: {"bytes", "content_type", "filename", "template", "public_url"} or None if Playwright unavailable."""
    if not playwright_available():
        return None
    template_name = choose_template(article, image_urls, forced_template=forced_template)
    html_doc = build_template_html(
        template_name=template_name,
        headline=headline,
        image_urls=image_urls,
        category_label=category_label,
        source_name=source_name,
        illustrative=illustrative,
        is_breaking=bool((article or {}).get("is_breaking")),
        bg_color=bg_color,
        timestamp_bdt=timestamp_bdt,
    )
    png_bytes = render_html_to_png(html_doc, width=1080, height=1350, device_scale_factor=2)
    slug_safe = re.sub(r"[^A-Za-z0-9-]+", "-", str((article or {}).get("slug") or (article or {}).get("id") or "card"))[:60].strip("-")
    filename = f"{slug_safe}-{template_name}.png"
    public_url = upload_card_to_public_storage(png_bytes, filename, content_type="image/png") if upload_to_storage else None
    return {
        "bytes": png_bytes,
        "content_type": "image/png",
        "filename": filename,
        "template": template_name,
        "public_url": public_url,
    }
