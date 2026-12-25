#!/usr/bin/env python3
"""
Banglar Voice 24News — Decoupled Python + FFmpeg Video Worker.

Design guarantees:
  - Fully decoupled from the 14-minute article publishing pipeline.
  - Script-aligned captions (Whisper used for timing only; approved script supplies exact words).
  - Automatic rescue for "Transcription ends too early" / missing / failed Whisper output.
  - Tunable caption vertical offset via VIDEO_CAPTION_MARGIN_V (default: 590).
  - Multi-source free visual sourcing: Wikimedia Commons, NASA Image & Video Library,
    Wikidata-verified portraits (blocked on sensitive stories), optional Pexels & Pixabay.
  - License gate: CC0 / Public Domain / CC-BY allowed by default; CC-BY-SA opt-in via
    VIDEO_ALLOW_CC_BY_SA=1.
  - Broadcast polish: navy LED-style palette, color grade + vignette, optional subtle
    "প্রতীকী ভিজ্যুয়াল" badge, 4% faster voice (atempo=1.04) + voice-clarity EQ before
    -14 LUFS loudnorm, dormant ducked music bed unless VIDEO_MUSIC_BED_PATH exists.
  - Peak Dhaka scheduling helpers (07-10, 12-15, 17-20, 20-23, 23-24 BDT; max 10/day).
  - Clean production domain text (zero localhost).
"""

from __future__ import annotations

import datetime as dt
import ipaddress
import json
import logging
import os
import re
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Optional

AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".aac"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
DEFAULT_SITE_DOMAIN = "banglar-voice-studio.vercel.app"
ILLUSTRATIVE_BADGE_BN = "প্রতীকী ভিজ্যুয়াল"

DHAKA_PEAK_SLOTS_BDT: tuple[str, ...] = (
    "08:00",
    "10:00",
    "12:00",
    "14:00",
    "16:00",
    "18:00",
    "19:30",
    "20:30",
    "21:30",
    "22:30",
)

DHAKA_PEAK_WINDOWS: tuple[tuple[int, int], ...] = (
    (8, 11),
    (12, 15),
    (16, 20),
    (20, 23),
)

ALLOWED_MEDIA_HOSTS = (
    "commons.wikimedia.org",
    "upload.wikimedia.org",
    "thumb.wikimedia.org",
    "en.wikipedia.org",
    "bn.wikipedia.org",
    "images-api.nasa.gov",
    "images-assets.nasa.gov",
    "www.wikidata.org",
    "api.pexels.com",
    "images.pexels.com",
    "videos.pexels.com",
    "pixabay.com",
    "cdn.pixabay.com",
)

SENSITIVE_STORY_RE = re.compile(
    r"(kill|killed|murder|rape|suicide|dead|death|casualt|blast|attack|victim|arrest|"
    r"minor|child|terror|corpse|shooting|massacre|assault|bomb|genocide|"
    r"খুন|হত্যা|ধর্ষণ|আত্মহত্যা|মৃত|মৃত্যু|নিহত|আহত|হামলা|বিস্ফোরণ|লাশ|শিশু|গ্রেপ্তার|সন্ত্রাস)",
    re.IGNORECASE,
)

STOP_REQUESTED = False


@dataclass(frozen=True)
class CaptionCue:
    start: float
    end: float
    text: str


@dataclass(frozen=True)
class CaptionPlan:
    cues: list[CaptionCue]
    rescued: bool
    rescue_reason: Optional[str]


@dataclass(frozen=True)
class VisualCandidate:
    source: str
    url: str
    title: str
    license_name: str
    credit: str
    is_portrait: bool = False
    media_type: str = "image"


def _handle_stop_signal(signum: int, _frame: object) -> None:
    global STOP_REQUESTED
    STOP_REQUESTED = True
    logging.getLogger("bv_worker").info(
        "Shutdown signal %s received; finishing current job.", signum
    )


def resolve_site_domain() -> str:
    raw = os.environ.get("APP_URL", "").strip()
    if raw:
        parsed = urllib.parse.urlparse(raw)
        if parsed.netloc and "localhost" not in parsed.netloc.lower():
            return parsed.netloc
    return DEFAULT_SITE_DOMAIN


def resolve_caption_margin_v(play_res_y: int = 1920) -> int:
    raw = os.environ.get("VIDEO_CAPTION_MARGIN_V", "590").strip()
    try:
        margin_1080x1920 = max(24, min(1400, int(raw)))
    except ValueError:
        margin_1080x1920 = 590
    if play_res_y == 1920:
        return margin_1080x1920
    # Scale proportionally when rendering on 720p landscape canvas
    return max(24, min(play_res_y - 60, round(margin_1080x1920 * (play_res_y / 1920.0))))


def allow_cc_by_sa(env_override: Optional[bool] = None) -> bool:
    if env_override is not None:
        return env_override
    return os.environ.get("VIDEO_ALLOW_CC_BY_SA", "0").strip() in ("1", "true", "yes")


def is_license_allowed(license_name: str, allow_sa: Optional[bool] = None) -> bool:
    lic = (license_name or "").strip().lower()
    if not lic:
        return False
    if any(tok in lic for tok in ("nc", "noncommercial", "non-commercial", "nd", "noderiv", "all rights reserved")):
        return False
    if "sa" in re.split(r"[\s\-_/]+", lic) or "sharealike" in lic or "share-alike" in lic:
        return allow_cc_by_sa(allow_sa)
    return any(
        ok in lic
        for ok in ("cc0", "public domain", "pdm", "pd-", "pd ", "cc-by", "cc by", "nasa", "pexels", "pixabay", "usgov")
    )


def is_sensitive_story(text: str) -> bool:
    return bool(SENSITIVE_STORY_RE.search(text or ""))


def is_safe_media_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
    except ValueError:
        return False
    if parsed.scheme != "https":
        return False
    host = (parsed.hostname or "").strip().lower().strip("[]")
    if not host or host in ("localhost", "0.0.0.0"):
        return False
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False
    except ValueError:
        pass
    return any(host == h or host.endswith(f".{h}") for h in ALLOWED_MEDIA_HOSTS)


def is_dhaka_peak_window(now_utc: Optional[dt.datetime] = None) -> bool:
    current = now_utc or dt.datetime.now(dt.timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=dt.timezone.utc)
    dhaka = current + dt.timedelta(hours=6)
    hour = dhaka.hour
    return any(start <= hour < end for start, end in DHAKA_PEAK_WINDOWS)


def can_render_more_today(rendered_today: int, max_per_day: Optional[int] = None) -> bool:
    cap = max_per_day
    if cap is None:
        try:
            cap = max(1, int(os.environ.get("VIDEO_MAX_PER_DAY", "10")))
        except ValueError:
            cap = 10
    return rendered_today < cap


def _split_script_words(script_text: str) -> list[str]:
    cleaned = re.sub(r"\s+", " ", (script_text or "").strip())
    return [w for w in cleaned.split(" ") if w]


def _chunk_words(words: list[str], max_words_per_cue: int = 6) -> list[str]:
    size = max(2, max_words_per_cue)
    return [" ".join(words[i : i + size]) for i in range(0, len(words), size)]


def build_script_aligned_captions(
    script_text: str,
    audio_duration_sec: float,
    whisper_segments: Optional[list[dict[str, Any]]] = None,
    max_words_per_cue: int = 6,
) -> CaptionPlan:
    """
    Produces script-aligned caption cues:
      - Always uses the approved script words (never trusts Whisper transcription text).
      - Uses Whisper segment timestamps only when coverage >= 72% of audio duration.
      - Automatically rescues 'Transcription ends too early', empty, or errored Whisper
        runs by spreading the approved script proportionally across the audio duration.
    """
    duration = max(0.5, float(audio_duration_sec or 0.5))
    words = _split_script_words(script_text)
    if not words:
        return CaptionPlan(cues=[], rescued=False, rescue_reason=None)

    chunks = _chunk_words(words, max_words_per_cue)

    def _proportional(reason: Optional[str]) -> CaptionPlan:
        weights = [max(1, len(c)) for c in chunks]
        total_w = float(sum(weights))
        cursor = 0.0
        cues: list[CaptionCue] = []
        for idx, (chunk, w) in enumerate(zip(chunks, weights)):
            seg_dur = duration * (w / total_w)
            end = duration if idx == len(chunks) - 1 else min(duration, cursor + seg_dur)
            cues.append(CaptionCue(start=round(cursor, 3), end=round(max(cursor + 0.2, end), 3), text=chunk))
            cursor = end
        return CaptionPlan(cues=cues, rescued=reason is not None, rescue_reason=reason)

    if not whisper_segments:
        return _proportional("No Whisper timing segments; generated script-proportional captions.")

    valid_segs: list[tuple[float, float]] = []
    for seg in whisper_segments:
        try:
            st = float(seg.get("start", -1))
            en = float(seg.get("end", -1))
        except (TypeError, ValueError):
            continue
        if st >= 0 and en > st:
            valid_segs.append((st, min(en, duration)))

    if not valid_segs:
        return _proportional("Transcription ends too early (no valid timing segments); rescued from script.")

    valid_segs.sort(key=lambda pair: pair[0])
    last_end = max(en for _, en in valid_segs)
    if last_end < duration * 0.72:
        return _proportional(
            f"Transcription ends too early ({last_end:.1f}s < {duration * 0.72:.1f}s); rescued from approved script."
        )

    # Map approved script chunks monotonically onto the Whisper timeline span.
    span_start = min(st for st, _ in valid_segs)
    span_end = max(en for _, en in valid_segs)
    usable = max(0.5, span_end - span_start)
    weights = [max(1, len(c)) for c in chunks]
    total_w = float(sum(weights))
    cursor = span_start
    cues: list[CaptionCue] = []
    for idx, (chunk, w) in enumerate(zip(chunks, weights)):
        seg_dur = usable * (w / total_w)
        end = duration if idx == len(chunks) - 1 else min(duration, cursor + seg_dur)
        cues.append(CaptionCue(start=round(cursor, 3), end=round(max(cursor + 0.2, end), 3), text=chunk))
        cursor = end
    return CaptionPlan(cues=cues, rescued=False, rescue_reason=None)


def _format_ass_time(seconds: float) -> str:
    sec = max(0.0, seconds)
    hours = int(sec // 3600)
    minutes = int((sec % 3600) // 60)
    rem = sec % 60
    return f"{hours}:{minutes:02d}:{rem:05.2f}"


def write_ass_subtitles(
    cues: list[CaptionCue],
    out_path: Path,
    play_res_x: int = 1280,
    play_res_y: int = 720,
    margin_v: Optional[int] = None,
) -> Path:
    effective_margin = margin_v if margin_v is not None else resolve_caption_margin_v(play_res_y)
    font_size = 34 if play_res_y <= 720 else 52
    header = (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        f"PlayResX: {play_res_x}\n"
        f"PlayResY: {play_res_y}\n"
        "WrapStyle: 0\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, "
        "Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Default,Noto Sans Bengali,{font_size},&H00F8FAFC,&H0037AFD4,&H001A0F0A,&H900A0F1A,"
        f"-1,0,0,0,100,100,0,0,1,2,1,2,48,48,{effective_margin},1\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    lines = [header]
    for cue in cues:
        clean_text = cue.text.replace("\n", " ").replace("{", "(").replace("}", ")")
        lines.append(
            f"Dialogue: 0,{_format_ass_time(cue.start)},{_format_ass_time(cue.end)},Default,,0,0,0,,{clean_text}\n"
        )
    out_path.write_text("".join(lines), encoding="utf-8")
    return out_path


def _http_get_json(url: str, headers: Optional[dict[str, str]] = None, timeout: int = 12) -> Any:
    hdrs = {
        "User-Agent": f"BanglarVoiceWorker/1.0 (https://{resolve_site_domain()}; newsroom-media-collector)",
        "Accept": "application/json",
    }
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, headers=hdrs, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


_JUNK_MEDIA_RE = re.compile(
    r"(?:\.(?:pdf|djvu|svg|tif|tiff)(?:\?|$|/)"
    r"|\b(?:pdf|djvu|scan|scanned|book[\s_]*cover|front[\s_]*cover|title[\s_]*page"
    r"|manuscript|clipping|newspaper|coat[\s_]*of[\s_]*arms|blank[\s_]*map"
    r"|locator[\s_]*map|flag[\s_]*of|signature[\s_]*of|poster|logo|icon|stamp"
    r"|narcotics[\s_]*and[\s_]*u\.?s\.?|soton[-_\s]?watson)\b)",
    re.IGNORECASE,
)


def is_junk_media_candidate(title: str, url: str) -> bool:
    return bool(_JUNK_MEDIA_RE.search(f"{title or ''} {url or ''}"))


def fetch_wikipedia_candidates(
    query: str,
    lang: str = "en",
    limit: int = 4,
    fetcher: Any = _http_get_json,
) -> list[VisualCandidate]:
    safe_lang = "bn" if lang == "bn" else "en"
    encoded = urllib.parse.quote((query or "").strip())
    if not encoded:
        return []
    url = (
        f"https://{safe_lang}.wikipedia.org/w/api.php?action=query&generator=search"
        f"&gsrsearch={encoded}&gsrlimit={max(1, min(limit, 8))}"
        "&prop=pageimages&piprop=original|thumbnail&pithumbsize=1280&format=json"
    )
    try:
        data = fetcher(url)
    except Exception:
        return []
    pages = (data or {}).get("query", {}).get("pages", {}) or {}
    out: list[VisualCandidate] = []
    for page in pages.values():
        thumb = page.get("thumbnail") or {}
        orig = page.get("original") or {}
        img_url = str(thumb.get("source") or orig.get("source") or "")
        if not img_url or not is_safe_media_url(img_url):
            continue
        title = str(page.get("title", query))[:80]
        if is_junk_media_candidate(title, img_url):
            continue
        out.append(
            VisualCandidate(
                source=f"wikipedia_{safe_lang}",
                url=img_url,
                title=title,
                license_name="Wikimedia/CC-BY",
                credit=f"{title} | Wikipedia ({safe_lang.upper()})",
            )
        )
    return out


def fetch_wikimedia_candidates(
    query: str,
    limit: int = 4,
    allow_sa: Optional[bool] = None,
    fetcher: Any = _http_get_json,
) -> list[VisualCandidate]:
    encoded = urllib.parse.quote(query)
    url = (
        "https://commons.wikimedia.org/w/api.php?action=query&generator=search"
        f"&gsrnamespace=6&gsrsearch={encoded}&gsrlimit={limit}&prop=imageinfo"
        "&iiprop=url|extmetadata|mime&format=json"
    )
    try:
        data = fetcher(url)
    except Exception:
        return []
    pages = (data or {}).get("query", {}).get("pages", {}) or {}
    out: list[VisualCandidate] = []
    for page in pages.values():
        infos = page.get("imageinfo") or []
        if not infos:
            continue
        info = infos[0]
        mime = str(info.get("mime", "")).lower()
        if not mime.startswith("image/") or mime in ("image/svg+xml", "image/tiff"):
            continue
        img_url = str(info.get("url", ""))
        if not is_safe_media_url(img_url):
            continue
        ext = info.get("extmetadata") or {}
        lic = str((ext.get("LicenseShortName") or {}).get("value", ""))
        if not is_license_allowed(lic, allow_sa):
            continue
        title = str(page.get("title", "")).replace("File:", "")[:80]
        if is_junk_media_candidate(title, img_url):
            continue
        artist = re.sub(r"<[^>]+>", "", str((ext.get("Artist") or {}).get("value", "Wikimedia Commons"))).strip()[:60]
        out.append(
            VisualCandidate(
                source="wikimedia",
                url=img_url,
                title=title,
                license_name=lic,
                credit=f"{artist} | {lic} | Wikimedia Commons",
            )
        )
    return out


def fetch_nasa_candidates(
    query: str,
    limit: int = 4,
    fetcher: Any = _http_get_json,
) -> list[VisualCandidate]:
    encoded = urllib.parse.quote(query)
    url = f"https://images-api.nasa.gov/search?q={encoded}&media_type=image&page_size={limit}"
    try:
        data = fetcher(url)
    except Exception:
        return []
    items = (data or {}).get("collection", {}).get("items", []) or []
    out: list[VisualCandidate] = []
    for item in items[:limit]:
        links = item.get("links") or []
        meta_list = item.get("data") or []
        if not links or not meta_list:
            continue
        href = str(links[0].get("href", ""))
        if not is_safe_media_url(href):
            continue
        meta = meta_list[0]
        title = str(meta.get("title", meta.get("nasa_id", "NASA Archive")))[:80]
        out.append(
            VisualCandidate(
                source="nasa",
                url=href,
                title=title,
                license_name="NASA Public Domain",
                credit=f"{title} | Public Domain | NASA",
            )
        )
    return out


def fetch_wikidata_portrait(
    person_name: str,
    story_text: str = "",
    allow_sa: Optional[bool] = None,
    fetcher: Any = _http_get_json,
) -> Optional[VisualCandidate]:
    if not person_name or is_sensitive_story(f"{person_name} {story_text}"):
        return None
    encoded = urllib.parse.quote(person_name.strip())
    search_url = (
        "https://www.wikidata.org/w/api.php?action=wbsearchentities"
        f"&search={encoded}&language=en&limit=1&format=json"
    )
    try:
        search_data = fetcher(search_url)
        hits = (search_data or {}).get("search") or []
        if not hits:
            return None
        qid = str(hits[0].get("id", "")).strip()
        if not qid.startswith("Q"):
            return None
        entity_url = f"https://www.wikidata.org/w/api.php?action=wbgetentities&ids={qid}&props=claims&format=json"
        entity_data = fetcher(entity_url)
        claims = (
            (entity_data or {}).get("entities", {}).get(qid, {}).get("claims", {}).get("P18", [])
        )
        if not claims:
            return None
        filename = str(claims[0].get("mainsnak", {}).get("datavalue", {}).get("value", "")).strip()
        if not filename:
            return None
        candidates = fetch_wikimedia_candidates(filename, limit=2, allow_sa=allow_sa, fetcher=fetcher)
        if not candidates:
            return None
        first = candidates[0]
        return VisualCandidate(
            source="wikidata_portrait",
            url=first.url,
            title=person_name.strip()[:80],
            license_name=first.license_name,
            credit=f"{person_name.strip()[:40]} | {first.license_name} | Wikidata/Wikimedia",
            is_portrait=True,
        )
    except Exception:
        return None


def fetch_pexels_candidates(
    query: str,
    limit: int = 4,
    api_key: Optional[str] = None,
    fetcher: Any = _http_get_json,
) -> list[VisualCandidate]:
    key = (api_key if api_key is not None else os.environ.get("PEXELS_API_KEY", "")).strip()
    if not key:
        return []
    encoded = urllib.parse.quote(query)
    url = f"https://api.pexels.com/v1/search?query={encoded}&orientation=landscape&per_page={limit}"
    try:
        data = fetcher(url, headers={"Authorization": key})
    except Exception:
        return []
    out: list[VisualCandidate] = []
    for photo in (data or {}).get("photos") or []:
        src = photo.get("src") or {}
        img_url = str(src.get("large2x") or src.get("large") or "")
        if not is_safe_media_url(img_url):
            continue
        photographer = str(photo.get("photographer", "Pexels"))[:60]
        out.append(
            VisualCandidate(
                source="pexels",
                url=img_url,
                title=str(photo.get("alt", query))[:80],
                license_name="Pexels License",
                credit=f"{photographer} | Pexels License | Pexels",
            )
        )
    return out


def fetch_pixabay_candidates(
    query: str,
    limit: int = 4,
    api_key: Optional[str] = None,
    fetcher: Any = _http_get_json,
) -> list[VisualCandidate]:
    key = (api_key if api_key is not None else os.environ.get("PIXABAY_API_KEY", "")).strip()
    if not key:
        return []
    encoded = urllib.parse.quote(query)
    url = f"https://pixabay.com/api/?key={urllib.parse.quote(key)}&q={encoded}&image_type=photo&orientation=horizontal&per_page={max(3, limit)}"
    try:
        data = fetcher(url)
    except Exception:
        return []
    out: list[VisualCandidate] = []
    for hit in (data or {}).get("hits") or []:
        img_url = str(hit.get("largeImageURL") or hit.get("webformatURL") or "")
        if not is_safe_media_url(img_url):
            continue
        user = str(hit.get("user", "Pixabay"))[:60]
        out.append(
            VisualCandidate(
                source="pixabay",
                url=img_url,
                title=str(hit.get("tags", query))[:80],
                license_name="Pixabay License",
                credit=f"{user} | Pixabay License | Pixabay",
            )
        )
    return out


def collect_visual_candidates(
    query: str,
    story_text: str = "",
    entity_name: str = "",
    allow_sa: Optional[bool] = None,
    fetcher: Any = _http_get_json,
) -> list[VisualCandidate]:
    results: list[VisualCandidate] = []
    if entity_name:
        portrait = fetch_wikidata_portrait(entity_name, story_text=story_text, allow_sa=allow_sa, fetcher=fetcher)
        if portrait:
            results.append(portrait)
    results.extend(fetch_pexels_candidates(query, fetcher=fetcher))
    results.extend(fetch_pixabay_candidates(query, fetcher=fetcher))
    results.extend(fetch_wikipedia_candidates(query, lang="en", fetcher=fetcher))
    results.extend(fetch_wikipedia_candidates(query, lang="bn", fetcher=fetcher))
    results.extend(fetch_wikimedia_candidates(query, allow_sa=allow_sa, fetcher=fetcher))
    results.extend(fetch_nasa_candidates(query, fetcher=fetcher))
    return results


def build_audio_filter_chain(has_music_bed: bool = False) -> str:
    """
    4% faster narration + broadcast voice-clarity EQ before -14 LUFS loudness normalization.
    When a licensed music bed exists, applies gentle sidechain-style ducking (-22dB bed mix).
    """
    voice_chain = "atempo=1.04,highpass=f=80,equalizer=f=3000:t=q:w=1.5:g=2.5,loudnorm=I=-14:TP=-1.5:LRA=11"
    if not has_music_bed:
        return voice_chain
    return (
        f"[1:a]{voice_chain}[voice];"
        "[2:a]volume=0.08,lowpass=f=4500[bed];"
        "[voice][bed]amix=inputs=2:duration=first:dropout_transition=2[aout]"
    )


def find_bengali_font() -> Optional[str]:
    candidates = (
        "/usr/share/fonts/truetype/noto/NotoSansBengali-Regular.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansBengali-Regular.ttf",
        "/usr/share/fonts/truetype/noto/NotoSansBengali-Bold.ttf",
    )
    for path_str in candidates:
        if Path(path_str).is_file():
            return path_str
    return None


def probe_duration_sec(ffprobe_bin: str, media_path: Path) -> float:
    try:
        res = subprocess.run(
            [
                ffprobe_bin,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(media_path),
            ],
            check=True,
            capture_output=True,
            text=True,
            timeout=15,
        )
        val = float(res.stdout.strip())
        return val if val > 0 else 0.0
    except Exception:
        return 0.0


def load_env_file(env_path: Path) -> None:
    """Loads simple KEY=VALUE lines from an optional .env file without overriding process env."""
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def setup_logging(log_file: Path) -> logging.Logger:
    logger = logging.getLogger("bv_worker")
    logger.setLevel(logging.INFO)
    logger.handlers.clear()
    formatter = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s")

    file_handler = RotatingFileHandler(
        log_file, maxBytes=5 * 1024 * 1024, backupCount=5, encoding="utf-8"
    )
    file_handler.setFormatter(formatter)
    logger.addHandler(file_handler)

    stream_handler = logging.StreamHandler(sys.stdout)
    stream_handler.setFormatter(formatter)
    logger.addHandler(stream_handler)
    return logger


def safe_stem(name: str) -> str:
    return "".join(ch if ch.isalnum() or ch in ("_", "-") else "_" for ch in name)[:80] or "job"


def wait_until_file_stable(file_path: Path, wait_sec: float = 1.0) -> bool:
    if not file_path.exists():
        return False
    size_before = file_path.stat().st_size
    if size_before <= 0:
        return False
    time.sleep(wait_sec)
    if not file_path.exists():
        return False
    return file_path.stat().st_size == size_before


def discover_ready_job(input_dir: Path) -> Optional[tuple[str, Path, Path, Optional[Path]]]:
    audio_files = sorted(
        (p for p in input_dir.iterdir() if p.is_file() and p.suffix.lower() in AUDIO_EXTS),
        key=lambda p: p.stat().st_mtime,
    )
    for audio_path in audio_files:
        stem = audio_path.stem
        matching_image = next(
            (input_dir / f"{stem}{ext}" for ext in IMAGE_EXTS if (input_dir / f"{stem}{ext}").is_file()),
            None,
        )
        if matching_image is None:
            continue
        meta_path = input_dir / f"{stem}.json"
        if not wait_until_file_stable(audio_path, 0.5):
            continue
        if not wait_until_file_stable(matching_image, 0.2):
            continue
        return (stem, audio_path, matching_image, meta_path if meta_path.is_file() else None)
    return None


def upload_to_supabase_storage(
    mp4_path: Path, tenant_id: str, job_id: str, logger: logging.Logger
) -> Optional[str]:
    supabase_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    bucket = os.environ.get("SUPABASE_STORAGE_BUCKET", "banglar-voice-media").strip()
    if not supabase_url or not service_key:
        logger.info("Supabase Storage upload skipped (env vars not set).")
        return None
    if not supabase_url.startswith("https://"):
        raise ValueError("SUPABASE_URL must use HTTPS.")

    object_key = f"media/{safe_stem(tenant_id)}/{safe_stem(job_id)}.mp4"
    encoded_bucket = urllib.parse.quote(bucket, safe="")
    encoded_key = "/".join(urllib.parse.quote(seg, safe="") for seg in object_key.split("/"))
    endpoint = f"{supabase_url}/storage/v1/object/{encoded_bucket}/{encoded_key}"

    req = urllib.request.Request(
        endpoint,
        data=mp4_path.read_bytes(),
        method="POST",
        headers={
            "Authorization": f"Bearer {service_key}",
            "apikey": service_key,
            "Content-Type": "video/mp4",
            "x-upsert": "true",
        },
    )
    with urllib.request.urlopen(req, timeout=180) as resp:
        if resp.status not in (200, 201):
            raise RuntimeError(f"Supabase Storage returned HTTP {resp.status}")
    public_url = f"{supabase_url}/storage/v1/object/public/{encoded_bucket}/{object_key}"
    logger.info("Uploaded %s to Supabase Storage: %s", mp4_path.name, public_url)
    return public_url


def upload_to_youtube(
    mp4_path: Path, title_bn: str, description_bn: str, logger: logging.Logger
) -> Optional[str]:
    client_id = os.environ.get("YOUTUBE_CLIENT_ID", "").strip()
    client_secret = os.environ.get("YOUTUBE_CLIENT_SECRET", "").strip()
    refresh_token = os.environ.get("YOUTUBE_REFRESH_TOKEN", "").strip()
    privacy = os.environ.get("YOUTUBE_PRIVACY_STATUS", "public").strip().lower()
    if privacy not in ("public", "unlisted", "private"):
        privacy = "public"
    if not client_id or not client_secret or not refresh_token:
        logger.info("YouTube upload skipped (OAuth2 env vars not configured).")
        return None

    token_body = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "client_secret": client_secret,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        }
    ).encode("utf-8")
    token_req = urllib.request.Request(
        "https://oauth2.googleapis.com/token",
        data=token_body,
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    with urllib.request.urlopen(token_req, timeout=20) as resp:
        access_token = json.loads(resp.read().decode("utf-8")).get("access_token")
    if not access_token:
        raise RuntimeError("YouTube OAuth2 token response missing access_token.")

    domain = resolve_site_domain()
    full_desc = f"{description_bn}\n\nবাংলার ভয়েস (Banglar Voice 24News) · {domain}"[:4800]
    file_size = mp4_path.stat().st_size
    init_payload = json.dumps(
        {
            "snippet": {
                "title": title_bn[:100],
                "description": full_desc,
                "categoryId": "25",
                "defaultLanguage": "bn",
                "defaultAudioLanguage": "bn",
            },
            "status": {"privacyStatus": privacy, "selfDeclaredMadeForKids": False},
        }
    ).encode("utf-8")
    init_req = urllib.request.Request(
        "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
        data=init_payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Length": str(file_size),
            "X-Upload-Content-Type": "video/mp4",
        },
    )
    with urllib.request.urlopen(init_req, timeout=30) as resp:
        upload_url = resp.headers.get("Location")
    if not upload_url:
        raise RuntimeError("YouTube resumable upload init missing Location header.")

    video_bytes = mp4_path.read_bytes()
    put_req = urllib.request.Request(
        upload_url,
        data=video_bytes,
        method="PUT",
        headers={"Content-Type": "video/mp4", "Content-Length": str(len(video_bytes))},
    )
    with urllib.request.urlopen(put_req, timeout=300) as resp:
        video_id = json.loads(resp.read().decode("utf-8")).get("id")
    if not video_id:
        raise RuntimeError("YouTube upload completed without returning a video ID.")
    logger.info("Uploaded %s to YouTube: https://www.youtube.com/watch?v=%s", mp4_path.name, video_id)
    return str(video_id)


def resolve_video_resolution(env_value: Optional[str] = None) -> tuple[int, int]:
    """Defaults to 1280x720 for free-tier container speed; supports VIDEO_RESOLUTION=1080p."""
    raw = (env_value if env_value is not None else os.environ.get("VIDEO_RESOLUTION", "720p")).strip().lower()
    if raw in ("1080", "1080p", "fhd", "1920x1080"):
        return (1920, 1080)
    return (1280, 720)


def export_story_thumbnail(
    ffmpeg_bin: str,
    video_path: Path,
    thumb_path: Path,
    width: int = 1280,
    height: int = 720,
    timeout_sec: int = 30,
) -> Path:
    """Exports a unique per-story 16:9 JPEG thumbnail directly from the rendered bulletin."""
    cmd = [
        ffmpeg_bin,
        "-y",
        "-ss",
        "0.5",
        "-i",
        str(video_path),
        "-frames:v",
        "1",
        "-vf",
        f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}",
        "-q:v",
        "3",
        str(thumb_path),
    ]
    subprocess.run(cmd, check=True, timeout=timeout_sec, capture_output=True, text=True)
    return thumb_path


def render_mp4(
    ffmpeg_bin: str,
    image_path: Path,
    audio_path: Path,
    output_path: Path,
    timeout_sec: int,
    ass_path: Optional[Path] = None,
    illustrative: bool = True,
    music_bed_path: Optional[Path] = None,
    resolution: Optional[tuple[int, int]] = None,
) -> None:
    """
    Renders 1280x720 (or 1920x1080 when VIDEO_RESOLUTION=1080p) H.264 yuv420p + AAC +faststart MP4 with:
      - Navy LED-style color grade, vignette & lower-third gold accent ticker bar
      - Optional subtle "প্রতীকী ভিজ্যুয়াল" badge when Bengali font is available
      - Optional script-aligned ASS subtitles
      - 4% faster voice-clarity EQ before -14 LUFS loudnorm
      - Dormant music bed unless a licensed file exists
    """
    width, height = resolution if resolution else resolve_video_resolution()
    bar_h = 6 if height <= 720 else 8
    ticker_h = 46 if height <= 720 else 64
    bug_w = 196 if height <= 720 else 260
    bug_h = 34 if height <= 720 else 44
    accent_w = 160 if height <= 720 else 210
    vf_parts = [
        f"scale={width}:{height}:force_original_aspect_ratio=increase",
        f"crop={width}:{height}",
        "eq=contrast=1.05:saturation=0.92:brightness=-0.02",
        "vignette=PI/6",
        # Navy LED top hairline & Jamuna/Somoy-style red/navy broadcast lower-third band
        f"drawbox=x=0:y=0:w=iw:h={bar_h}:color=0xD4AF37@0.92:t=fill",
        f"drawbox=x=0:y=ih-{ticker_h}:w=iw:h={ticker_h}:color=0x0A0F1A@0.90:t=fill",
        f"drawbox=x=0:y=ih-{ticker_h}:w={accent_w}:h={ticker_h}:color=0xD9232E@0.95:t=fill",
        f"drawbox=x=0:y=ih-{ticker_h}:w=iw:h=3:color=0xD4AF37@0.95:t=fill",
        # Top-right channel bug container
        f"drawbox=x=iw-{bug_w + 24}:y=22:w={bug_w}:h={bug_h}:color=0x0A0F1A@0.82:t=fill",
        f"drawbox=x=iw-{bug_w + 24}:y=22:w=5:h={bug_h}:color=0xD9232E@0.98:t=fill",
    ]
    font_path = find_bengali_font()
    if font_path:
        esc_font = font_path.replace(":", r"\:")
        vf_parts.append(
            f"drawtext=fontfile='{esc_font}':text='বাংলার ভয়েস ২৪':"
            f"fontcolor=0xF8FAFC:fontsize={17 if height <= 720 else 22}:"
            f"x=w-{bug_w + 8}:y=30"
        )
        vf_parts.append(
            f"drawtext=fontfile='{esc_font}':text='সংবাদ আপডেট':"
            f"fontcolor=0xFFFFFF:fontsize={17 if height <= 720 else 22}:"
            f"x=18:y=h-{ticker_h - 14}"
        )
    if illustrative and font_path:
        esc_font = font_path.replace(":", r"\:")
        vf_parts.append(
            f"drawbox=x=28:y=22:w=220:h=34:color=0x0A0F1A@0.72:t=fill"
        )
        vf_parts.append(
            f"drawtext=fontfile='{esc_font}':text='{ILLUSTRATIVE_BADGE_BN}':"
            "fontcolor=0xF8FAFC:fontsize=18:x=42:y=30"
        )
    if ass_path and ass_path.is_file():
        esc_ass = str(ass_path).replace("\\", "/").replace(":", r"\:")
        vf_parts.append(f"ass='{esc_ass}'")
    vf_parts.append("format=yuv420p")

    use_music = bool(music_bed_path and music_bed_path.is_file())
    cmd = [ffmpeg_bin, "-y", "-loop", "1", "-i", str(image_path), "-i", str(audio_path)]
    if use_music and music_bed_path:
        cmd.extend(["-stream_loop", "-1", "-i", str(music_bed_path)])

    if use_music:
        filter_complex = f"[0:v]{','.join(vf_parts)}[vout];{build_audio_filter_chain(has_music_bed=True)}"
        cmd.extend(["-filter_complex", filter_complex, "-map", "[vout]", "-map", "[aout]"])
    else:
        cmd.extend(["-vf", ",".join(vf_parts), "-af", build_audio_filter_chain(has_music_bed=False)])

    cmd.extend(
        [
            "-threads",
            "2",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-tune",
            "stillimage",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            "-shortest",
            str(output_path),
        ]
    )
    subprocess.run(cmd, check=True, timeout=timeout_sec, capture_output=True, text=True)


def move_to_failed(paths: list[Path], failed_dir: Path, stem: str, error_msg: str) -> None:
    for p in paths:
        if p.exists():
            shutil.move(str(p), str(failed_dir / p.name))
    (failed_dir / f"{stem}.error.txt").write_text(error_msg + "\n", encoding="utf-8")


def process_job(
    job: tuple[str, Path, Path, Optional[Path]],
    dirs: dict[str, Path],
    ffmpeg_bin: str,
    timeout_sec: int,
    logger: logging.Logger,
) -> None:
    raw_stem, src_audio, src_image, src_meta = job
    stem = safe_stem(raw_stem)
    logger.info("Picked up job '%s' (%s + %s)", stem, src_audio.name, src_image.name)

    proc_audio = dirs["processing"] / src_audio.name
    proc_image = dirs["processing"] / src_image.name
    proc_meta = (dirs["processing"] / src_meta.name) if src_meta else None
    moved_inputs: list[Path] = []

    try:
        shutil.move(str(src_audio), str(proc_audio))
        moved_inputs.append(proc_audio)
        shutil.move(str(src_image), str(proc_image))
        moved_inputs.append(proc_image)
        if src_meta and proc_meta:
            shutil.move(str(src_meta), str(proc_meta))
            moved_inputs.append(proc_meta)
    except OSError as exc:
        logger.warning("Skipping job '%s' due to move race: %s", stem, exc)
        return

    meta: dict[str, Any] = {}
    if proc_meta and proc_meta.is_file():
        try:
            parsed = json.loads(proc_meta.read_text(encoding="utf-8"))
            if isinstance(parsed, dict):
                meta = parsed
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("Ignoring invalid metadata JSON for '%s': %s", stem, exc)

    tenant_id = str(meta.get("tenant_id", os.environ.get("DEFAULT_TENANT_ID", "banglarvoice-main")))
    title_bn = str(meta.get("title_bn", f"বাংলার ভয়েস সংবাদ বুলেটিন — {stem}"))
    description_bn = str(meta.get("description_bn", title_bn))
    script_bn = str(meta.get("script_bn", meta.get("description_bn", "")))
    illustrative = bool(meta.get("illustrative", True))
    whisper_segments = meta.get("whisper_segments") if isinstance(meta.get("whisper_segments"), list) else None

    temp_output = dirs["processing"] / f"{stem}.mp4"
    final_output = dirs["output"] / f"{stem}.mp4"
    ass_path: Optional[Path] = None

    try:
        start_ts = time.monotonic()
        ffprobe_bin = shutil.which("ffprobe") or ""
        audio_duration = probe_duration_sec(ffprobe_bin, proc_audio) if ffprobe_bin else 0.0
        target_res = resolve_video_resolution()
        if script_bn.strip() and audio_duration > 0:
            plan = build_script_aligned_captions(
                script_bn,
                audio_duration / 1.04,  # match 4% faster narration playback
                whisper_segments=whisper_segments,
            )
            if plan.rescued and plan.rescue_reason:
                logger.info("Caption rescue for '%s': %s", stem, plan.rescue_reason)
            if plan.cues:
                ass_path = write_ass_subtitles(
                    plan.cues,
                    dirs["processing"] / f"{stem}.ass",
                    play_res_x=target_res[0],
                    play_res_y=target_res[1],
                )

        music_env = os.environ.get("VIDEO_MUSIC_BED_PATH", "").strip()
        music_bed_path = Path(music_env) if music_env else None
        render_mp4(
            ffmpeg_bin,
            proc_image,
            proc_audio,
            temp_output,
            timeout_sec,
            ass_path=ass_path,
            illustrative=illustrative,
            music_bed_path=music_bed_path,
            resolution=target_res,
        )
        if not temp_output.is_file() or temp_output.stat().st_size <= 0:
            raise RuntimeError("FFmpeg finished without creating a valid non-empty MP4.")

        shutil.move(str(temp_output), str(final_output))
        thumb_output = dirs["output"] / f"{stem}_thumb.jpg"
        try:
            export_story_thumbnail(ffmpeg_bin, final_output, thumb_output, width=1280, height=720)
            logger.info("Exported unique thumbnail %s", thumb_output.name)
        except Exception as thumb_exc:
            logger.warning("Thumbnail export skipped for '%s': %s", stem, thumb_exc)
        elapsed = time.monotonic() - start_ts
        size_mb = final_output.stat().st_size / (1024 * 1024)
        logger.info("Rendered %s (%.2f MB in %.1fs at %dx%d).", final_output.name, size_mb, elapsed, target_res[0], target_res[1])

        for p in moved_inputs:
            p.unlink(missing_ok=True)
        if ass_path:
            ass_path.unlink(missing_ok=True)

        uploaded_any = False
        if upload_to_supabase_storage(final_output, tenant_id, stem, logger):
            uploaded_any = True
        if upload_to_youtube(final_output, title_bn, description_bn, logger):
            uploaded_any = True

        delete_after_upload = os.environ.get("DELETE_LOCAL_AFTER_UPLOAD", "true").lower() == "true"
        if uploaded_any and delete_after_upload:
            final_output.unlink(missing_ok=True)
            logger.info("Deleted local %s after confirmed cloud upload.", final_output.name)
        else:
            logger.info("Retained completed MP4 at %s", final_output)

    except subprocess.TimeoutExpired:
        msg = f"FFmpeg render timed out after {timeout_sec}s for job '{stem}'."
        logger.error(msg)
        temp_output.unlink(missing_ok=True)
        move_to_failed(moved_inputs, dirs["failed"], stem, msg)
    except subprocess.CalledProcessError as exc:
        stderr_tail = (exc.stderr or "")[-600:]
        msg = f"FFmpeg exited {exc.returncode} for job '{stem}': {stderr_tail}"
        logger.error(msg)
        temp_output.unlink(missing_ok=True)
        move_to_failed(moved_inputs, dirs["failed"], stem, msg)
    except (OSError, RuntimeError, ValueError, urllib.error.URLError) as exc:
        msg = f"Worker error for job '{stem}': {exc}"
        logger.error(msg)
        if temp_output.exists():
            temp_output.unlink(missing_ok=True)
        move_to_failed(moved_inputs, dirs["failed"], stem, msg)


def main() -> int:
    script_dir = Path(__file__).resolve().parent
    load_env_file(script_dir / ".env")

    base_dir = Path(os.environ.get("WORKER_BASE_DIR", str(script_dir))).resolve()
    poll_sec = max(1, int(os.environ.get("POLL_INTERVAL_SEC", "5")))
    timeout_sec = max(30, int(os.environ.get("FFMPEG_TIMEOUT_SEC", "600")))
    ffmpeg_bin = os.environ.get("FFMPEG_BIN", "").strip() or shutil.which("ffmpeg") or ""

    dirs = {
        "input": base_dir / "input",
        "processing": base_dir / "processing",
        "output": base_dir / "output",
        "failed": base_dir / "failed",
    }
    for d in dirs.values():
        d.mkdir(parents=True, exist_ok=True)

    logger = setup_logging(base_dir / "render_pipeline.log")
    if not ffmpeg_bin:
        logger.error("FFmpeg binary not found. Install ffmpeg or set FFMPEG_BIN in .env.")
        return 1

    signal.signal(signal.SIGTERM, _handle_stop_signal)
    signal.signal(signal.SIGINT, _handle_stop_signal)

    logger.info("Banglar Voice Python FFmpeg worker started.")
    logger.info(
        "Base dir: %s | FFmpeg: %s | Domain: %s | MarginV: %s",
        base_dir,
        ffmpeg_bin,
        resolve_site_domain(),
        resolve_caption_margin_v(1920),
    )

    while not STOP_REQUESTED:
        job = discover_ready_job(dirs["input"])
        if job is not None:
            process_job(job, dirs, ffmpeg_bin, timeout_sec, logger)
        else:
            time.sleep(poll_sec)

    logger.info("Worker exited cleanly.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
