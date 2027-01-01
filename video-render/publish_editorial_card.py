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

BDT = dt.timezone(dt.timedelta(hours=6))
SITE = "https://www.banglarvoice24news.com"
UA = "BanglarVoiceEditorialCards/1.1 (https://banglarvoice24news.com)"
FB_DAILY_CARD_LIMIT = 12
FB_MIN_SPACING_MINUTES = 45
TELEGRAM_CAPTION_LIMIT = 1024

CATEGORY_BN = {
    "national": "জাতীয়",
    "bangladesh": "বাংলাদেশ",
    "international": "আন্তর্জাতিক",
    "world": "আন্তর্জাতিক",
    "economy": "অর্থনীতি",
    "business": "অর্থনীতি",
    "sports": "খেলা",
    "technology": "প্রযুক্তি",
    "tech": "প্রযুক্তি",
    "politics": "রাজনীতি",
    "entertainment": "বিনোদন",
    "health": "স্বাস্থ্য",
    "education": "শিক্ষা",
    "city": "মহানগর",
    "quiz": "কুইজ",
    "poll": "পোল",
}
BAD_STOCK_WORDS = re.compile(
    r"\b(kingfisher|bird|sunset|sunrise|flower|butterfly|puppy|kitten|wallpaper|clipart|flag of bahrain)\b",
    re.I,
)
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


def recent_used_media(days=3):
    since = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    used = set()
    try:
        jobs = db(f"video_generation_jobs?created_at=gte.{since}&select=script_json&order=created_at.desc&limit=80") or []
        for j in jobs:
            meta = j.get("script_json") or {}
            if isinstance(meta, dict):
                for u in meta.get("used_media_keys") or []:
                    if isinstance(u, str) and u:
                        used.add(u)
    except Exception:
        pass
    return used


def find_commons_image(term, used_keys):
    try:
        q = urllib.parse.urlencode({
            "action": "query", "format": "json", "generator": "search",
            "gsrnamespace": 6, "gsrsearch": f"{term} filetype:bitmap", "gsrlimit": 10,
            "prop": "imageinfo", "iiprop": "url|size|extmetadata", "iiurlwidth": 1600,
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
            if re.search(r"\.(svg|pdf|tiff?|djvu)(?:\?|$)", url, re.I):
                continue
            if (info.get("thumbwidth") or info.get("width") or 0) < 640:
                continue
            key = normalize_media_key(url)
            if key and key not in used_keys:
                return url
    except Exception as e:
        log("commons lookup warning:", str(e)[:140])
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
        "featured_image,thumbnail_url,image_rights_verified,category_key,is_breaking"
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


def render_card_asset(article, headline_clean, img_candidates, cat_bn, source_clean, illustrative, feat_url, upload_to_storage=True):
    timestamp_bdt = editorial_card.format_bdt_timestamp()
    try:
        rendered = editorial_card.render_editorial_card(
            article,
            headline=headline_clean,
            image_urls=img_candidates,
            category_label=cat_bn,
            source_name=source_clean,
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

    photo, is_stock = brand.news_photo(feat_url, bool(article.get("image_rights_verified")), article.get("category_key"))
    try:
        image = brand.photocard(
            headline_clean,
            photo,
            illustrative=is_stock,
            category_label=cat_bn,
            source_name=source_clean,
        )
    finally:
        photo.close()
    return image, "image/jpeg", "card.jpg", None, "pillow-fallback", timestamp_bdt


def run_dry_run(output_path):
    sample_article = {
        "id": "dry-run-sample",
        "slug": "bangladesh-digital-news-automation-sample",
        "title_bn": "ঢাকায় আধুনিক গণমাধ্যম ও ডিজিটাল সাংবাদিকতায় নতুন মাইলফলক অর্জন",
        "title_en": "Dhaka digital journalism milestone",
        "excerpt_bn": "বাংলাদেশসহ বিশ্বজুড়ে বাংলা ভাষার পাঠকদের জন্য দ্রুত ও নির্ভুল সংবাদ পরিবেশনে নতুন প্রযুক্তি যুক্ত হয়েছে।",
        "source_name": "বাংলার ভয়েস ডেস্ক",
        "category_key": "national",
        "is_breaking": True,
        "image_rights_verified": False,
    }
    headline = fix_names(plain(sample_article["title_bn"]))
    cat_bn = CATEGORY_BN["national"]
    ts_bdt = editorial_card.format_bdt_timestamp()
    out_file = Path(output_path)
    out_file.parent.mkdir(parents=True, exist_ok=True)

    # Zero network calls in dry-run: render directly from locked HTML template (Playwright) or Pillow fallback.
    try:
        if editorial_card.playwright_available():
            rendered = editorial_card.render_editorial_card(
                sample_article,
                headline=headline,
                image_urls=[],
                category_label=cat_bn,
                source_name=sample_article["source_name"],
                illustrative=True,
                forced_template="overlay-single",
                timestamp_bdt=ts_bdt,
                upload_to_storage=False,
            )
            if rendered:
                out_file.write_bytes(rendered["bytes"])
                log(
                    "DRY-RUN OK",
                    f"engine=playwright({rendered['template']})",
                    f"output={out_file}",
                    f"bytes={len(rendered['bytes'])}",
                    f"timestamp={ts_bdt}",
                )
                return 0
    except Exception as e:
        log("dry-run Playwright warning, trying Pillow fallback:", str(e)[:180])

    # Graceful Pillow fallback when Playwright Chromium isn't available locally.
    try:
        photo, is_stock = brand.news_photo("", False, sample_article["category_key"])
        try:
            image = brand.photocard(
                headline,
                photo,
                illustrative=is_stock,
                category_label=cat_bn,
                source_name=sample_article["source_name"],
            )
        finally:
            photo.close()
        out_file.write_bytes(image)
        log(
            "DRY-RUN OK",
            "engine=pillow-fallback",
            f"output={out_file}",
            f"bytes={len(image)}",
            f"timestamp={ts_bdt}",
        )
        return 0
    except Exception as e:
        html_preview = editorial_card.build_template_html(
            template_name="overlay-single",
            headline=headline,
            image_urls=[],
            category_label=cat_bn,
            source_name=sample_article["source_name"],
            illustrative=True,
            is_breaking=True,
            timestamp_bdt=ts_bdt,
        )
        html_out = out_file.with_suffix(".html")
        html_out.write_text(html_preview, encoding="utf-8")
        log(
            "DRY-RUN HTML-ONLY",
            f"reason={str(e)[:120]}",
            f"html={html_out}",
            f"bytes={html_out.stat().st_size}",
            f"timestamp={ts_bdt}",
        )
        return 1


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
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    if args.dry_run:
        return run_dry_run(args.output)

    now = dt.datetime.now(BDT)
    force = env("FORCE") == "true"
    if env("FACEBOOK_CARDS", "true") != "true":
        return log("card skipped: FACEBOOK_CARDS disabled")
    if not force and not 7 <= now.hour < 23:
        return log("card skipped: outside 07:00-23:00 BDT window")

    page = env("FACEBOOK_PAGE_ID") or vault("SOCIAL_FACEBOOK_PAGE_ID")
    token = env("FACEBOOK_PAGE_TOKEN") or vault("SOCIAL_FACEBOOK_PAGE_TOKEN")
    if not page or not token:
        return log("card skipped: no Page credentials")
    page, token = page.strip(), token.strip()

    allowed, reason = check_rate_limits(now, force=force)
    if not allowed:
        return log("card skipped:", reason)

    rows = fetch_candidate_articles()
    recent_keys = recent_used_media(days=3)
    chosen = None
    for a in rows:
        if a.get("field_report_id") and not a.get("human_verified"):
            continue
        if a.get("card_published_at"):
            continue
        if db(f"facebook_article_posts?article_id=eq.{a['id']}&select=article_id"):
            continue
        if db(f"social_posts?article_id=eq.{a['id']}&platform=eq.facebook&status=eq.published&select=article_id"):
            continue
        img_key = normalize_media_key(a.get("featured_image") or a.get("thumbnail_url") or "")
        if a.get("image_rights_verified") and img_key and img_key in recent_keys:
            continue
        chosen = a
        break
    if not chosen:
        return log("card skipped: no eligible new article")

    cat_bn = CATEGORY_BN.get((chosen.get("category_key") or "").lower(), "সর্বশেষ")
    headline_clean = fix_names(plain(chosen["title_bn"]))
    source_clean = plain(chosen.get("source_name") or "")
    feat_url = chosen.get("featured_image") or chosen.get("thumbnail_url") or ""
    img_candidates = (
        [feat_url]
        if chosen.get("image_rights_verified") and editorial_card.is_safe_image_src(feat_url)
        else []
    )
    illustrative = not bool(img_candidates)
    if not img_candidates:
        term = plain(chosen.get("title_en") or "")[:60] or "Dhaka Bangladesh city"
        alt = find_commons_image(term, recent_keys)
        if alt:
            img_candidates = [alt]

    image, content_type, filename, public_url, template_used, ts_bdt = render_card_asset(
        chosen,
        headline_clean,
        img_candidates,
        cat_bn,
        source_clean,
        illustrative,
        feat_url,
        upload_to_storage=True,
    )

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
    mark_article_card_published(chosen["id"], post_id)
    first_comment(post_id, chosen["slug"], token)
    telegram_send_photo(
        chosen,
        image_bytes=image,
        content_type=content_type,
        filename=filename,
        public_url=public_url,
    )
    del image
    gc.collect()
    log(
        "editorial card published",
        post_id,
        f"template={template_used}",
        f"via={'url' if public_url else 'multipart'}",
        f"timestamp={ts_bdt}",
    )


if __name__ == "__main__":
    raise SystemExit(main() or 0)
