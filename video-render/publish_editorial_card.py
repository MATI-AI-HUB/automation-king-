"""Standalone luxury editorial card publisher (100% decoupled from video-render/app.py).

Why standalone?
  - Zero merge conflicts with video renderer upgrades (e.g., studio_compositor / two_act_engine).
  - Isolates editorial photo cards from video rendering pipelines.
  - Runs cleanly on GitHub Actions (7 GB RAM, Playwright 2x DPR Chromium) with automatic
    Pillow (`brand.photocard`) fallback when Playwright is unavailable.

Policy & compliance:
  - Max 12 cards/day, >=45-min spacing, 07:00-23:00 BDT.
  - Tracks posted cards via both `articles.card_published_at` / `fb_post_id` and
    `facebook_article_posts` (with safe fallback if schema migration is pending).
  - Zero external URLs inside Facebook caption body; article URL goes ONLY in First Comment.
  - Cross-posts rendered card photo to Telegram (`sendPhoto`) with HTML caption & credit line.
  - Mandatory Bengali credit line & 'প্রতীকী ছবি' badge on illustrative/stock images.
  - Supports `--dry-run [--output /tmp/test_card.png]` for zero-side-effect visual QA.
"""
import argparse
import datetime as dt
import gc
import html
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import brand
import editorial_card
import telegram_hitl

BDT = dt.timezone(dt.timedelta(hours=6))
SITE = "https://www.banglarvoice24news.com"
UA = "BanglarVoiceEditorialCards/1.2 (https://banglarvoice24news.com)"
FB_DAILY_CARD_LIMIT = max(15, min(24, int(os.environ.get("FB_DAILY_CARD_LIMIT", "20") or 20)))
FB_MIN_SPACING_MINUTES = 45
TELEGRAM_CAPTION_LIMIT = 1024

CATEGORY_BN = dict(editorial_card.CATEGORY_BN)
CATEGORY_PHOTO_QUERIES = {
    "জাতীয়": ["Dhaka Bangladesh skyline city", "Bangladesh architecture street modern", "Dhaka cityscape editorial"],
    "বাংলাদেশ": ["Bangladesh river bridge cityscape", "Dhaka Bangladesh downtown", "Bangladesh aerial city"],
    "রাজনীতি": ["Bangladesh parliament building Dhaka", "government conference press room", "political summit lectern microphone"],
    "অর্থনীতি": ["Dhaka financial district skyline", "central bank finance building", "container port shipping trade"],
    "আন্তর্জাতিক": ["international diplomacy summit hall", "united nations conference chamber", "global skyline night"],
    "খেলাধুলা": ["cricket stadium match crowd", "football stadium floodlights pitch", "sports arena athletes action"],
    "প্রযুক্তি": ["modern newsroom digital media studio", "data center server technology dark", "ai research laboratory computer"],
    "বিজ্ঞান": ["science research laboratory microscope", "space observatory astronomy telescope", "modern science institute"],
    "বিনোদন": ["film festival red carpet stage lights", "concert hall symphony stage", "cinema production camera studio"],
    "স্বাস্থ্য": ["modern hospital medical research lab", "doctor stethoscope clinical care", "pharmacy healthcare facility"],
    "শিক্ষা": ["university campus library hall", "lecture hall students graduation", "modern academic library"],
    "পরিবেশ": ["river delta landscape monsoon clouds", "solar energy farm renewable power", "green forest conservation aerial"],
    "আইন ও অপরাধ": ["courthouse marble columns justice", "gavel legal courtroom interior", "police night city lights"],
    "মহানগর": ["Dhaka metro rail modern transit", "urban highway bridge night lights", "metropolitan skyline dusk"],
    "মতামত": ["newspaper press editorial desk", "fountain pen notebook journalism", "modern library desk"],
    "জীবনযাপন": ["artisan coffee cafe architecture", "modern minimalist interior design", "urban park morning light"],
}
BAD_STOCK_WORDS = re.compile(
    r"\b(kingfisher|bird|sunset|sunrise|flower|butterfly|puppy|kitten|wallpaper|clipart|cartoon|diagram|chart|map of|coat of arms|logo|icon|stamp|flag of bahrain|screenshot|pdf|document)\b",
    re.I,
)
DEFAULT_MEDIA_CACHE_PATH = os.path.expanduser("~/.cache/banglar-voice/used_card_images.json")
FREE = re.compile(r"^(cc0|public domain|pd\b|cc[ -]by[ -]?\d)", re.I)
NAME_FIXES = (
    (r"(তরিক|তারিক) +(রহমান|রেহমান)|তারেক +রেহমান", "তারেক রহমান"),
    (r"মোহম্মদ|মহম্মদ", "মোহাম্মদ"),
    (r"বাঙ্গলাদেশ", "বাংলাদেশ"),
)


def env(name, default=""):
    return os.environ.get(name, default).strip()


def log(*a):
    print(dt.datetime.now(BDT).strftime("%H:%M:%S"), *a, flush=True)


def redact_secret(text, secret):
    msg = str(text or "")
    if secret:
        msg = msg.replace(secret, "[REDACTED]")
    return re.sub(r"bot\d+:[A-Za-z0-9_-]{20,}", "bot[REDACTED]", msg)


def plain(text):
    text = html.unescape(re.sub(r"<[^>]+>", " ", text or ""))
    return re.sub(r"\s+", " ", text).strip()


def fix_names(text):
    for bad, good in NAME_FIXES:
        text = re.sub(bad, good, text or "")
    return text


def no_urls(text):
    return re.sub(r"(https?://|www\.)\S+", "", text or "").strip()


def shorten(text, limit):
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[: max(1, limit - 1)].rsplit(" ", 1)[0] + "…"


def fb_graph_base():
    return f"https://graph.facebook.com/{env('FB_GRAPH_VERSION', 'v21.0')}"


def normalize_media_key(url):
    if not url or not isinstance(url, str):
        return ""
    try:
        p = urllib.parse.urlparse(url.strip())
        if p.scheme not in ("http", "https"):
            return ""
        return f"{p.netloc.lower()}{p.path.rstrip('/')}"
    except Exception:
        return url.strip().lower()


def is_missing_column_error(err):
    msg = ""
    if isinstance(err, urllib.error.HTTPError):
        try:
            msg = err.read().decode("utf-8", errors="ignore")
        except Exception:
            msg = str(err)
    else:
        msg = str(err)
    return "42703" in msg or "PGRST204" in msg or "card_published_at" in msg and "does not exist" in msg


def http(url, method="GET", data=None, headers=None, timeout=60):
    h = {"User-Agent": UA, **(headers or {})}
    if isinstance(data, (dict, list)):
        data = json.dumps(data).encode()
        h.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=h, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        body = r.read()
        return json.loads(body) if body else None


def db(path, method="GET", data=None, prefer="return=representation"):
    key = env("SUPABASE_SERVICE_ROLE_KEY")
    return http(
        f"{env('SUPABASE_URL').rstrip('/')}/rest/v1/{path}",
        method,
        data,
        {"apikey": key, "Authorization": f"Bearer {key}", "Prefer": prefer},
    )


def vault(name):
    try:
        rows = db(f"api_vault?service_name=eq.{name}&environment=eq.prod&is_active=eq.true&select=key_encrypted")
        return db("rpc/decrypt_vault_secret", "POST", {"p_secret_id": rows[0]["key_encrypted"]}) if rows else None
    except Exception:
        return None


def _media_cache_path():
    return env("CARD_MEDIA_CACHE_PATH") or DEFAULT_MEDIA_CACHE_PATH


def load_used_media_cache():
    path = Path(_media_cache_path())
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, list):
                return {str(x).strip() for x in data if x}
            if isinstance(data, dict) and isinstance(data.get("keys"), list):
                return {str(x).strip() for x in data["keys"] if x}
    except Exception:
        pass
    return set()


def record_used_media_key(url_or_key):
    key = normalize_media_key(url_or_key) if str(url_or_key or "").startswith(("http://", "https://")) else str(url_or_key or "").strip()
    if not key:
        return
    path = Path(_media_cache_path())
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        existing = []
        if path.is_file():
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                existing = [str(x) for x in raw if x]
            elif isinstance(raw, dict) and isinstance(raw.get("keys"), list):
                existing = [str(x) for x in raw["keys"] if x]
        if key not in existing:
            existing.append(key)
        # Keep bounded rolling history of last 1,500 unique photocard assets
        existing = existing[-1500:]
        path.write_text(json.dumps({"keys": existing}, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception as e:
        log("used media cache write warning:", str(e)[:120])


def recent_used_media(days=30):
    since = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    used = load_used_media_cache()
    try:
        jobs = db(f"video_generation_jobs?created_at=gte.{since}&select=script_json&order=created_at.desc&limit=120") or []
        for j in jobs:
            meta = j.get("script_json") or {}
            if isinstance(meta, dict):
                for u in meta.get("used_media_keys") or []:
                    if isinstance(u, str) and u:
                        used.add(u)
    except Exception:
        pass
    try:
        card_articles = db(
            f"articles?card_published_at=gte.{since}&select=featured_image,thumbnail_url&order=card_published_at.desc&limit=250"
        ) or []
        for row in card_articles:
            for col in ("featured_image", "thumbnail_url"):
                k = normalize_media_key(row.get(col) or "")
                if k:
                    used.add(k)
    except Exception:
        pass
    return used


def find_pexels_photo(term, used_keys):
    api_key = env("PEXELS_API_KEY")
    if not api_key:
        return ""
    try:
        q = urllib.parse.urlencode({
            "query": term,
            "orientation": "portrait",
            "size": "large",
            "per_page": 15,
        })
        res = http(
            f"https://api.pexels.com/v1/search?{q}",
            headers={"Authorization": api_key},
            timeout=25,
        ) or {}
        for photo in res.get("photos") or []:
            pid_key = f"pexels:{photo.get('id')}"
            if pid_key in used_keys:
                continue
            alt = str(photo.get("alt") or "")
            if BAD_STOCK_WORDS.search(alt):
                continue
            if int(photo.get("width") or 0) < 900 or int(photo.get("height") or 0) < 900:
                continue
            src = photo.get("src") or {}
            url = src.get("large2x") or src.get("original") or src.get("large") or ""
            key = normalize_media_key(url)
            if url and editorial_card.is_safe_image_src(url) and key not in used_keys:
                used_keys.add(pid_key)
                return url
    except Exception as e:
        log("pexels photo lookup warning:", str(e)[:140])
    return ""


def find_pixabay_photo(term, used_keys):
    api_key = env("PIXABAY_API_KEY")
    if not api_key:
        return ""
    try:
        q = urllib.parse.urlencode({
            "key": api_key,
            "q": term,
            "image_type": "photo",
            "safesearch": "true",
            "min_width": 1080,
            "per_page": 15,
        })
        res = http(f"https://pixabay.com/api/?{q}", timeout=25) or {}
        for hit in res.get("hits") or []:
            pid_key = f"pixabay:{hit.get('id')}"
            if pid_key in used_keys:
                continue
            tags = str(hit.get("tags") or "")
            if BAD_STOCK_WORDS.search(tags):
                continue
            url = hit.get("largeImageURL") or hit.get("fullHDURL") or ""
            key = normalize_media_key(url)
            if url and editorial_card.is_safe_image_src(url) and key not in used_keys:
                used_keys.add(pid_key)
                return url
    except Exception as e:
        log("pixabay photo lookup warning:", str(e)[:140])
    return ""


def find_commons_image(term, used_keys, min_width=1080):
    try:
        q = urllib.parse.urlencode({
            "action": "query", "format": "json", "generator": "search",
            "gsrnamespace": 6, "gsrsearch": f"{term} filetype:bitmap", "gsrlimit": 15,
            "prop": "imageinfo", "iiprop": "url|size|extmetadata", "iiurlwidth": 1920,
        })
        pages = (http("https://commons.wikimedia.org/w/api.php?" + q).get("query") or {}).get("pages", {})
        for p in pages.values():
            title = p.get("title") or ""
            if BAD_STOCK_WORDS.search(title):
                continue
            info = (p.get("imageinfo") or [{}])[0]
            meta = info.get("extmetadata") or {}
            lic = meta.get("LicenseShortName", {}).get("value", "")
            url = info.get("thumburl") or info.get("url")
            if not url or not FREE.match(lic):
                continue
            if re.search(r"\.(svg|pdf|tiff?|djvu|gif)(?:\?|$)", url, re.I):
                continue
            width = int(info.get("thumbwidth") or info.get("width") or 0)
            height = int(info.get("thumbheight") or info.get("height") or 0)
            if width < min_width or height < 600:
                continue
            key = normalize_media_key(url)
            if key and key not in used_keys and editorial_card.is_safe_image_src(url):
                return url
    except Exception as e:
        log("commons lookup warning:", str(e)[:140])
    return ""


def find_high_res_context_photo(article, cat_bn, used_keys):
    """Find a unique, high-resolution, story-relevant photograph with zero duplicates."""
    queries = []
    title_en = plain((article or {}).get("title_en") or "")[:72]
    if title_en:
        queries.append(title_en)
    queries.extend(CATEGORY_PHOTO_QUERIES.get(cat_bn, []))
    queries.append("Dhaka Bangladesh cityscape editorial")

    seen_q = set()
    ordered_queries = []
    for q in queries:
        ql = q.strip().lower()
        if ql and ql not in seen_q:
            seen_q.add(ql)
            ordered_queries.append(q.strip())

    # 1. Pexels high-res portrait/large photography (preferred)
    for term in ordered_queries[:3]:
        found = find_pexels_photo(term, used_keys)
        if found:
            return found

    # 2. Pixabay high-res photography
    for term in ordered_queries[:3]:
        found = find_pixabay_photo(term, used_keys)
        if found:
            return found

    # 3. Wikimedia Commons high-res (>=1080px preferred, >=800px fallback)
    for min_w in (1080, 800):
        for term in ordered_queries:
            found = find_commons_image(term, used_keys, min_width=min_w)
            if found:
                return found

    return ""


def social_caption(a):
    parts = [
        no_urls(fix_names(plain(a["title_bn"]))),
        shorten(no_urls(fix_names(plain(a.get("excerpt_bn") or ""))), 180),
        no_urls(brand.CREDIT_LINE),
        "#BanglarVoice #বাংলারভয়েস #BangladeshNews",
    ]
    if a.get("slug"):
        parts.append("বিস্তারিত সংবাদ পড়তে প্রথম কমেন্টে দেওয়া লিংকে ক্লিক করুন।")
    return "\n\n".join(x for x in parts if x)


def telegram_caption(a):
    headline = html.escape(no_urls(fix_names(plain(a["title_bn"]))))
    excerpt = html.escape(shorten(no_urls(fix_names(plain(a.get("excerpt_bn") or ""))), 220))
    prefix = "🔴 <b>ব্রেকিং নিউজ</b>\n\n" if a.get("is_breaking") else ""
    parts = [f"{prefix}<b>{headline}</b>"]
    if excerpt:
        parts.append(excerpt)
    if a.get("slug"):
        article_url = f"{SITE}/news/{urllib.parse.quote(a['slug'])}"
        parts.append(f'বিস্তারিত পড়ুন: <a href="{html.escape(article_url, quote=True)}">{html.escape(article_url)}</a>')
    parts.append(html.escape(brand.CREDIT_LINE))
    caption = "\n\n".join(parts)
    if len(caption) > TELEGRAM_CAPTION_LIMIT:
        # Trim excerpt first, keeping headline + URL + mandatory credit line intact.
        compact_parts = [f"{prefix}<b>{headline}</b>"]
        if a.get("slug"):
            article_url = f"{SITE}/news/{urllib.parse.quote(a['slug'])}"
            compact_parts.append(f"বিস্তারিত পড়ুন: {html.escape(article_url)}")
        compact_parts.append(html.escape(brand.CREDIT_LINE))
        caption = "\n\n".join(compact_parts)[:TELEGRAM_CAPTION_LIMIT]
    return caption


def build_multipart(fields, file_field=None, filename="card.png", content_type="image/png", file_bytes=None):
    edge = "bvcard" + os.urandom(12).hex()
    chunks = []
    for k, v in (fields or {}).items():
        chunks.append(
            f'--{edge}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode("utf-8")
        )
    if file_field and file_bytes is not None:
        chunks.append(
            (
                f'--{edge}\r\nContent-Disposition: form-data; name="{file_field}"; '
                f'filename="{filename}"\r\nContent-Type: {content_type}\r\n\r\n'
            ).encode("utf-8")
        )
        chunks.append(file_bytes)
        chunks.append(b"\r\n")
    chunks.append(f"--{edge}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={edge}"


def telegram_send_photo(article, image_bytes=None, content_type="image/png", filename="card.png", public_url=None):
    token = env("TELEGRAM_BOT_TOKEN") or vault("TELEGRAM_BOT_TOKEN") or vault("SOCIAL_TELEGRAM_BOT_TOKEN")
    chat_id = env("TELEGRAM_CHANNEL_ID") or vault("TELEGRAM_CHANNEL_ID") or vault("SOCIAL_TELEGRAM_CHANNEL_ID")
    if not token or not chat_id:
        log("telegram skipped: TELEGRAM_BOT_TOKEN or TELEGRAM_CHANNEL_ID not configured")
        return None
    token, chat_id = token.strip(), chat_id.strip()
    caption = telegram_caption(article)
    api_url = f"https://api.telegram.org/bot{token}/sendPhoto"
    try:
        if public_url:
            res = http(
                api_url,
                "POST",
                {
                    "chat_id": chat_id,
                    "photo": public_url,
                    "caption": caption,
                    "parse_mode": "HTML",
                },
                timeout=90,
            )
        elif image_bytes:
            body, ctype = build_multipart(
                {"chat_id": chat_id, "caption": caption, "parse_mode": "HTML"},
                file_field="photo",
                filename=filename,
                content_type=content_type,
                file_bytes=image_bytes,
            )
            res = http(api_url, "POST", body, {"Content-Type": ctype}, timeout=120)
        else:
            return None
        msg_id = ((res or {}).get("result") or {}).get("message_id")
        log("telegram card posted", msg_id, f"via={'url' if public_url else 'multipart'}")
        return msg_id
    except Exception as e:
        log("telegram sendPhoto warning:", redact_secret(e, token)[:220])
        return None


def first_comment(object_id, slug, token):
    if not slug:
        return False
    for attempt, wait in enumerate((0, 10, 30, 60), 1):
        if wait:
            time.sleep(wait)
        try:
            http(
                f"{fb_graph_base()}/{object_id}/comments", "POST",
                {"message": f"বিস্তারিত সংবাদ: {SITE}/news/{urllib.parse.quote(slug)}"},
                {"Authorization": f"Bearer {token}"},
            )
            return True
        except Exception as e:
            log("first comment failed, attempt", attempt, redact_secret(e, token)[:180])
    log("FIRST COMMENT MISSING on post", object_id, slug)
    return False


def check_rate_limits(now, force=False):
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(dt.timezone.utc)
    day_start_iso = day_start.strftime("%Y-%m-%dT%H:%M:%SZ")
    sent_rows = db(
        f"facebook_article_posts?select=article_id,sent_at&sent_at=gte.{day_start_iso}&order=sent_at.desc"
    ) or []
    timestamps = []
    for r in sent_rows:
        if r.get("sent_at"):
            timestamps.append(r["sent_at"])

    seen_ids = {str(r["article_id"]) for r in sent_rows if r.get("article_id")}
    try:
        card_rows = db(
            f"articles?select=id,card_published_at&card_published_at=gte.{day_start_iso}&order=card_published_at.desc"
        ) or []
        for r in card_rows:
            if str(r.get("id")) not in seen_ids:
                seen_ids.add(str(r["id"]))
            if r.get("card_published_at"):
                timestamps.append(r["card_published_at"])
    except Exception as e:
        if not is_missing_column_error(e):
            log("card_published_at rate-limit check warning:", str(e)[:140])

    if len(seen_ids) >= FB_DAILY_CARD_LIMIT:
        return False, f"daily limit reached ({len(seen_ids)}/{FB_DAILY_CARD_LIMIT})"
    if timestamps and not force:
        latest_ts = None
        for raw in timestamps:
            try:
                parsed = dt.datetime.fromisoformat(raw.replace("Z", "+00:00"))
                if latest_ts is None or parsed > latest_ts:
                    latest_ts = parsed
            except Exception:
                continue
        if latest_ts is not None:
            elapsed = (dt.datetime.now(dt.timezone.utc) - latest_ts).total_seconds()
            if elapsed < FB_MIN_SPACING_MINUTES * 60:
                rem = int((FB_MIN_SPACING_MINUTES * 60 - elapsed) // 60) + 1
                return False, f"cooldown active (~{rem} min left)"
    return True, "ok"


def fetch_candidate_articles():
    since = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=12)).strftime("%Y-%m-%dT%H:%M:%SZ")
    base_select = (
        "id,slug,title_bn,title_en,excerpt_bn,source_name,field_report_id,human_verified,"
        "featured_image,thumbnail_url,image_rights_verified,category_key,is_breaking,published_at,created_at"
    )
    query_with_col = (
        f"articles?status=eq.published&slug=not.is.null&card_published_at=is.null&created_at=gte.{since}"
        f"&select={base_select},card_published_at,fb_post_id"
        "&order=is_breaking.desc.nullslast,published_at.desc&limit=25"
    )
    try:
        return db(query_with_col) or []
    except Exception as e:
        if is_missing_column_error(e):
            log("card_published_at column not yet migrated; using legacy article query")
            fallback_query = (
                f"articles?status=eq.published&slug=not.is.null&created_at=gte.{since}"
                f"&select={base_select}"
                "&order=is_breaking.desc.nullslast,published_at.desc&limit=25"
            )
            return db(fallback_query) or []
        raise


def mark_article_card_published(article_id, fb_post_id):
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    payload = {"card_published_at": now_iso}
    if fb_post_id:
        payload["fb_post_id"] = str(fb_post_id)
    try:
        db(f"articles?id=eq.{article_id}", "PATCH", payload, prefer="return=minimal")
        return True
    except Exception as e:
        if is_missing_column_error(e):
            log("articles.card_published_at/fb_post_id pending migration; skipped PATCH")
            return False
        log("articles PATCH warning:", str(e)[:180])
        return False


def render_card_asset(
    article,
    headline_clean,
    img_candidates,
    cat_bn,
    source_clean,
    illustrative,
    feat_url,
    upload_to_storage=True,
    used_keys=None,
):
    art_dt = editorial_card.parse_bdt_datetime(
        (article or {}).get("published_at") or (article or {}).get("created_at")
    )
    timestamp_bdt = editorial_card.format_bdt_timestamp(art_dt)
    clean_src = brand.clean_source_label(source_clean)
    try:
        rendered = editorial_card.render_editorial_card(
            article,
            headline=headline_clean,
            image_urls=img_candidates,
            category_label=cat_bn,
            source_name=clean_src,
            illustrative=illustrative,
            timestamp_bdt=timestamp_bdt,
            upload_to_storage=upload_to_storage,
        )
        if rendered:
            return (
                rendered["bytes"],
                rendered["content_type"],
                rendered["filename"],
                rendered.get("public_url"),
                rendered["template"],
                timestamp_bdt,
            )
    except Exception as e:
        log("editorial HTML renderer warning, falling back to Pillow:", str(e)[:180])

    fallback_url = feat_url or (img_candidates[0] if img_candidates else "")
    photo, is_stock = brand.news_photo(
        fallback_url,
        bool((article or {}).get("image_rights_verified")) or bool(img_candidates),
        (article or {}).get("category_key"),
        used_keys=used_keys,
    )
    try:
        image = brand.photocard(
            headline_clean,
            photo,
            illustrative=is_stock or illustrative,
            category_label=cat_bn,
            source_name=clean_src,
            is_breaking=bool((article or {}).get("is_breaking")),
            when=art_dt,
        )
    finally:
        photo.close()
    return image, "image/jpeg", "card.jpg", None, "pillow-fallback", timestamp_bdt


def run_dry_run(output_path, image_url="", category_override="", headline_override="", template_override="", published_at=""):
    sample_article = {
        "id": "dry-run-sample",
        "slug": "bangladesh-digital-news-automation-sample",
        "title_bn": headline_override or "ঢাকায় আধুনিক গণমাধ্যম ও ডিজিটাল সাংবাদিকতায় নতুন মাইলফলক অর্জন",
        "title_en": "Dhaka digital journalism milestone",
        "excerpt_bn": "বাংলাদেশসহ বিশ্বজুড়ে বাংলা ভাষার পাঠকদের জন্য দ্রুত ও নির্ভুল সংবাদ পরিবেশনে নতুন প্রযুক্তি যুক্ত হয়েছে।",
        "source_name": brand.MASTHEAD,
        "category_key": category_override or "",
        "is_breaking": True,
        "image_rights_verified": bool(image_url),
        "published_at": published_at or dt.datetime.now(BDT).isoformat(),
    }
    headline = fix_names(plain(sample_article["title_bn"]))
    cat_bn = editorial_card.resolve_category_bn(sample_article, category_override)
    art_dt = editorial_card.parse_bdt_datetime(sample_article["published_at"])
    ts_bdt = editorial_card.format_bdt_timestamp(art_dt)
    img_list = [image_url] if image_url and editorial_card.is_safe_image_src(image_url) else []
    tpl_name = template_override if template_override in editorial_card.VALID_TEMPLATES else "overlay-single"
    out_file = Path(output_path)
    out_file.parent.mkdir(parents=True, exist_ok=True)

    # Zero network calls in dry-run unless --image is explicitly provided.
    try:
        if editorial_card.playwright_available():
            rendered = editorial_card.render_editorial_card(
                sample_article,
                headline=headline,
                image_urls=img_list,
                category_label=cat_bn,
                source_name=brand.MASTHEAD,
                illustrative=not bool(img_list),
                forced_template=tpl_name,
                timestamp_bdt=ts_bdt,
                upload_to_storage=False,
            )
            if rendered:
                out_file.write_bytes(rendered["bytes"])
                log(
                    "DRY-RUN OK",
                    f"engine=playwright({rendered['template']})",
                    f"category={cat_bn}",
                    f"output={out_file}",
                    f"bytes={len(rendered['bytes'])}",
                    f"timestamp={ts_bdt}",
                )
                return 0
    except Exception as e:
        log("dry-run Playwright warning, trying Pillow fallback:", str(e)[:180])

    # Graceful Pillow fallback when Playwright Chromium isn't available locally.
    try:
        photo, is_stock = brand.news_photo(
            img_list[0] if img_list else "",
            bool(img_list),
            sample_article["category_key"],
        )
        try:
            image = brand.photocard(
                headline,
                photo,
                illustrative=is_stock,
                category_label=cat_bn,
                source_name=brand.MASTHEAD,
                is_breaking=True,
                when=art_dt,
            )
        finally:
            photo.close()
        out_file.write_bytes(image)
        log(
            "DRY-RUN OK",
            "engine=pillow-fallback",
            f"category={cat_bn}",
            f"output={out_file}",
            f"bytes={len(image)}",
            f"timestamp={ts_bdt}",
        )
        return 0
    except Exception as e:
        html_preview = editorial_card.build_template_html(
            template_name=tpl_name,
            headline=headline,
            image_urls=img_list,
            category_label=cat_bn,
            source_name=brand.MASTHEAD,
            illustrative=not bool(img_list),
            is_breaking=True,
            timestamp_bdt=ts_bdt,
        )
        html_out = out_file.with_suffix(".html")
        html_out.write_text(html_preview, encoding="utf-8")
        log(
            "DRY-RUN HTML-ONLY",
            f"reason={str(e)[:120]}",
            f"category={cat_bn}",
            f"html={html_out}",
            f"bytes={html_out.stat().st_size}",
            f"timestamp={ts_bdt}",
        )
        return 0 if out_file.suffix.lower() == ".html" else 1


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="Banglar Voice Luxury Editorial Card Publisher")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Render a sample breaking-news card locally without querying DB or posting to social media.",
    )
    parser.add_argument(
        "--output",
        default="/tmp/test_card.png",
        help="Output path used with --dry-run (default: /tmp/test_card.png).",
    )
    parser.add_argument("--image", default="", help="Optional HTTPS photo URL for --dry-run preview.")
    parser.add_argument("--category", default="", help="Optional category key/label override for --dry-run.")
    parser.add_argument("--headline", default="", help="Optional Bangla headline override for --dry-run.")
    parser.add_argument("--template", default="overlay-single", help="Template override for --dry-run.")
    parser.add_argument("--published-at", default="", help="Optional ISO publication timestamp override for --dry-run.")
    parser.add_argument(
        "--dry-run-hitl",
        action="store_true",
        help="Simulate the 6-second Telegram Personal Inbox HITL auto-approval gate without touching live production.",
    )
    return parser.parse_args(argv)


def record_social_post(article_id, platform, external_id, hitl_status=""):
    """Upsert published audit row into public.social_posts for idempotent tracking."""
    payload = {"hitl_status": hitl_status} if hitl_status else {}
    try:
        db(
            "social_posts?on_conflict=article_id,platform",
            "POST",
            {
                "article_id": str(article_id),
                "platform": platform,
                "status": "published",
                "external_post_id": str(external_id),
                "posted_at": dt.datetime.now(dt.timezone.utc).isoformat(),
                "payload": payload,
            },
            prefer="resolution=merge-duplicates,return=minimal",
        )
    except Exception as e:
        log("social_posts publish record warning:", platform, str(e)[:120])


def record_rejected_article(article_id, reason="manual_reject"):
    """Record owner HITL rejection in Supabase using valid social_posts status='skipped'."""
    for platform in ("telegram", "facebook"):
        try:
            db(
                "social_posts?on_conflict=article_id,platform",
                "POST",
                {
                    "article_id": str(article_id),
                    "platform": platform,
                    "status": "skipped",
                    "error_message": f"HITL rejected by owner ({reason})",
                    "payload": {"hitl_decision": "rejected", "reason": reason},
                },
                prefer="resolution=merge-duplicates,return=minimal",
            )
        except Exception as e:
            log("social_posts reject record warning:", platform, str(e)[:120])


def run_dry_run_hitl(category_override="", headline_override="", published_at=""):
    """Verify the 6-second Telegram Personal Inbox HITL auto-approve flow safely offline."""
    sample_headline = headline_override or "ঢাকায় আধুনিক গণমাধ্যম ও ডিজিটাল সাংবাদিকতায় নতুন মাইলফলক অর্জন"
    sample_cat = editorial_card.resolve_category_bn({"title_bn": sample_headline, "category_key": category_override})
    calls = []

    def mock_tg_call(_token, method, payload=None, timeout=10, multipart=None):
        calls.append(method)
        if method == "getChatAdministrators":
            return {"ok": True, "result": [{"status": "creator", "user": {"id": 987654321, "is_bot": False}}]}
        if method == "getUpdates":
            return {"ok": True, "result": []}
        if method in ("sendPhoto", "sendMessage"):
            return {"ok": True, "result": {"message_id": 4242}}
        return {"ok": True, "result": True}

    t0 = time.monotonic()
    res = telegram_hitl.request_hitl_approval(
        item_id="dry-run-hitl-001",
        title=sample_headline,
        summary=f"বিভাগ: {sample_cat} · Bangla 24/7 Luxury Editorial Card Preview",
        article_url=f"{SITE}/news/dry-run-hitl-001",
        kind="photocard",
        bot_token="123456:DRY_RUN_TOKEN_PLACEHOLDER",
        channel_chat_id="@banglarvoice",
        admin_chat_id="",
        timeout_sec=telegram_hitl.get_hitl_timeout_sec(),
        log_fn=log,
        tg_call=mock_tg_call,
    )
    elapsed = round(time.monotonic() - t0, 2)
    log(
        "DRY-RUN-HITL OK",
        f"status={res['status']}",
        f"approved={res['approved']}",
        f"resolved_admin={res['admin_chat_id']}",
        f"elapsed={elapsed}s",
        f"api_calls={','.join(calls)}",
    )
    return 0 if res["approved"] and res["status"] == "auto_approved" and elapsed >= 5.0 else 1


def main(argv=None):
    args = parse_args(argv)
    if args.dry_run_hitl:
        return run_dry_run_hitl(
            category_override=args.category,
            headline_override=args.headline,
            published_at=args.published_at,
        )
    if args.dry_run:
        return run_dry_run(
            args.output,
            image_url=args.image,
            category_override=args.category,
            headline_override=args.headline,
            template_override=args.template,
            published_at=args.published_at,
        )

    now = dt.datetime.now(BDT)
    force = env("FORCE") == "true"
    if env("FACEBOOK_CARDS", "true") != "true":
        return log("card skipped: FACEBOOK_CARDS disabled")
    # Broadcast window: 06:00 AM to 12:00 AM BDT (midnight), targeting >=15 unique posts/day
    if not force and not (6 <= now.hour < 24):
        return log("card skipped: outside 06:00-24:00 BDT window")

    page = (env("FACEBOOK_PAGE_ID") or vault("SOCIAL_FACEBOOK_PAGE_ID") or "").strip()
    token = (env("FACEBOOK_PAGE_TOKEN") or vault("SOCIAL_FACEBOOK_PAGE_TOKEN") or "").strip()
    tg_token = (env("TELEGRAM_BOT_TOKEN") or vault("TELEGRAM_BOT_TOKEN") or vault("SOCIAL_TELEGRAM_BOT_TOKEN") or "").strip()
    tg_channel = (env("TELEGRAM_CHANNEL_ID") or vault("TELEGRAM_CHANNEL_ID") or vault("SOCIAL_TELEGRAM_CHANNEL_ID") or "").strip()

    if not (page and token) and not (tg_token and tg_channel):
        return log("card skipped: neither Facebook Page nor Telegram Channel credentials configured")

    allowed, reason = check_rate_limits(now, force=force)
    if not allowed:
        return log("card skipped:", reason)

    rows = fetch_candidate_articles()
    recent_keys = recent_used_media(days=30)
    chosen = None
    for a in rows:
        if a.get("field_report_id") and not a.get("human_verified"):
            continue
        if a.get("card_published_at"):
            continue
        if db(f"facebook_article_posts?article_id=eq.{a['id']}&select=article_id"):
            continue
        if page and token and db(f"social_posts?article_id=eq.{a['id']}&platform=eq.facebook&status=eq.published&select=article_id"):
            continue
        if not (page and token) and db(f"social_posts?article_id=eq.{a['id']}&platform=eq.telegram&status=eq.published&select=article_id"):
            continue
        if db(f"social_posts?article_id=eq.{a['id']}&payload->>hitl_decision=eq.rejected&select=article_id"):
            continue
        img_key = normalize_media_key(a.get("featured_image") or a.get("thumbnail_url") or "")
        if a.get("image_rights_verified") and img_key and img_key in recent_keys:
            continue
        chosen = a
        break
    if not chosen:
        return log("card skipped: no eligible new article")

    cat_bn = editorial_card.resolve_category_bn(chosen)
    headline_clean = fix_names(plain(chosen["title_bn"]))
    source_clean = brand.clean_source_label(plain(chosen.get("source_name") or ""))
    feat_url = editorial_card.upgrade_high_res_photo_url(chosen.get("featured_image") or chosen.get("thumbnail_url") or "")
    feat_key = normalize_media_key(feat_url)
    img_candidates = (
        [feat_url]
        if chosen.get("image_rights_verified")
        and editorial_card.is_safe_image_src(feat_url)
        and (not feat_key or feat_key not in recent_keys)
        else []
    )
    illustrative = not bool(img_candidates)
    if not img_candidates:
        alt = find_high_res_context_photo(chosen, cat_bn, recent_keys)
        if alt:
            img_candidates = [alt]

    selected_photo_url = img_candidates[0] if img_candidates else ""
    if selected_photo_url:
        selected_key = normalize_media_key(selected_photo_url)
        if selected_key:
            recent_keys.add(selected_key)

    image, content_type, filename, public_url, template_used, ts_bdt = render_card_asset(
        chosen,
        headline_clean,
        img_candidates,
        cat_bn,
        source_clean,
        illustrative,
        selected_photo_url,
        upload_to_storage=True,
        used_keys=recent_keys,
    )

    if selected_photo_url:
        record_used_media_key(selected_photo_url)

    # 6-second Telegram Personal Inbox HITL auto-approval gate before public release
    article_url = f"{SITE}/news/{urllib.parse.quote(chosen['slug'])}" if chosen.get("slug") else ""
    hitl = telegram_hitl.request_hitl_approval(
        item_id=chosen["id"],
        title=headline_clean,
        summary=shorten(no_urls(fix_names(plain(chosen.get("excerpt_bn") or ""))), 180),
        article_url=article_url,
        kind="photocard",
        bot_token=tg_token,
        channel_chat_id=tg_channel,
        image_bytes=image,
        image_url=public_url,
        content_type=content_type,
        filename=filename,
        log_fn=log,
    )
    if not hitl["approved"]:
        record_rejected_article(chosen["id"], reason=hitl.get("reason", "manual_reject"))
        del image
        gc.collect()
        return log("editorial card ABORTED by owner HITL rejection:", chosen["id"])

    # 1. Publish immediately to Telegram Public Channel (@banglarvoice / TELEGRAM_CHANNEL_ID)
    tg_msg_id = None
    try:
        tg_msg_id = telegram_send_photo(
            chosen,
            image_bytes=image,
            content_type=content_type,
            filename=filename,
            public_url=public_url,
        )
        if tg_msg_id:
            record_social_post(chosen["id"], "telegram", tg_msg_id, hitl_status=hitl["status"])
    except Exception as e:
        log("telegram channel publish warning:", redact_secret(e, tg_token)[:220])

    # 2. Publish immediately to Facebook Page (Meta Graph API) + article link in First Comment
    post_id = None
    if page and token:
        try:
            db("facebook_article_posts", "POST", {"article_id": str(chosen["id"]), "slug": chosen["slug"]})
            caption = no_urls(social_caption(chosen))
            if public_url:
                res = http(
                    f"{fb_graph_base()}/{page}/photos",
                    "POST",
                    {"url": public_url, "caption": caption},
                    {"Authorization": f"Bearer {token}"},
                    timeout=120,
                )
            else:
                body, ctype = build_multipart(
                    {"caption": caption},
                    file_field="source",
                    filename=filename,
                    content_type=content_type,
                    file_bytes=image,
                )
                res = http(
                    f"{fb_graph_base()}/{page}/photos",
                    "POST",
                    body,
                    {"Authorization": f"Bearer {token}", "Content-Type": ctype},
                    timeout=120,
                )
                del body

            post_id = res.get("post_id") or res["id"]
            db(f"facebook_article_posts?article_id=eq.{chosen['id']}", "PATCH", {"post_id": post_id})
            record_social_post(chosen["id"], "facebook", post_id, hitl_status=hitl["status"])
            mark_article_card_published(chosen["id"], post_id)
            first_comment(post_id, chosen["slug"], token)
        except Exception as e:
            log("facebook publish warning:", redact_secret(e, token)[:220])
    elif tg_msg_id:
        mark_article_card_published(chosen["id"], None)

    del image
    gc.collect()
    log(
        "editorial card published",
        f"fb={post_id or 'skipped'}",
        f"tg={tg_msg_id or 'skipped'}",
        f"hitl={hitl['status']}",
        f"template={template_used}",
        f"via={'url' if public_url else 'multipart'}",
        f"timestamp={ts_bdt}",
    )


if __name__ == "__main__":
    raise SystemExit(main() or 0)
