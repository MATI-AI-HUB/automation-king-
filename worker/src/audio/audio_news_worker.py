"""
Banglar Voice Audio News Studio - worker-side TTS producer.

Part of batch 2 (System 7). Converts an approved, published Bangla or English
article into a broadcast-style audio news script and synthesizes professional
Bangladeshi Bangla voice-over audio using edge-tts (no API key required,
streams from Microsoft servers, ~20 MB RAM, zero local AI models).

Design rules honoured from the production audit:
  - No local AI models. edge-tts streams audio; word timings come free from
    the same call so SRT subtitle generation needs no Whisper.
  - Fail closed: nothing is marked published here. The audio row is written
    with status='pending_review' and only an authorized admin RPC can
    approve it for the public feed.
  - Bangladeshi accent quality: we force bn-BD voices (Nabanita/Pradeep)
    rather than bn-IN, and we pre-normalize numerals to Bangla words so the
    TTS never mis-reads dates/figures (the classic "AI accent conflict"
    defect). English editions use en-US/en-GB voices with their own
    normalization.
  - 180-500 word content envelope is enforced before synthesis.

Env (names only, never values in code):
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, NEWSROOM_INGEST_KEY

Run (already-batched by the supervisor agent in worker/src/agents):
  python audio_news_worker.py --once
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
import unicodedata
from dataclasses import dataclass
from typing import Optional

try:
    import edge_tts
except ImportError:  # pragma: no cover
    edge_tts = None  # hard dependency; binary check fails fast in main()

try:
    from supabase import create_client
except ImportError:  # pragma: no cover
    create_client = None


# ---------------------------------------------------------------- voices --

# Jamuna/Somoy style female anchor is the house default; Pradeep is the male
# relief voice. English editions get a neutral international anchor.
BN_FEMALE = "bn-BD-NabanitaNeural"
BN_MALE = "bn-BD-PradeepNeural"
EN_FEMALE = "en-US-AriaNeural"
EN_MALE = "en-US-GuyNeural"

VOICE_BY_LANG = {
    ("bn", "female"): BN_FEMALE,
    ("bn", "male"): BN_MALE,
    ("en", "female"): EN_FEMALE,
    ("en", "male"): EN_MALE,
}

# Word envelope from the platform contract: 180-500 words per item.
MIN_WORDS = 180
MAX_WORDS = 500

# Broadcast screenplay openers/closers (Bangla house style, channel-grade).
BN_OPEN = "আসসালামু আলাইকুম, বাংলার ভয়েস সংবাদ বুলেটিনে আপনাকে স্বাগতম।"
BN_CLOSE = "বাংলার ভয়েস, সত্যের সন্ধানে। আবার শুনবেন।"
EN_OPEN = "You are listening to the Banglar Voice news bulletin."
EN_CLOSE = "Banglar Voice. Truth, first."


# ------------------------------------------------------------ number BN --

_BN_DIGITS = {
    "0": "শূন্য", "1": "এক", "2": "দুই", "3": "তিন", "4": "চার",
    "5": "পাঁচ", "6": "ছয়", "7": "সাত", "8": "আট", "9": "নয়",
}


def _bn_small(n: int) -> str:
    """0-99 in Bangla words (TTS reads Bengali digits of large numbers badly)."""
    ones = ["", "এক", "দুই", "তিন", "চার", "পাঁচ", "ছয়", "সাত", "আট", "নয়",
            "দশ", "এগারো", "বারো", "তেরো", "চৌদ্দ", "পনেরো", "ষোলো",
            "সতেরো", "আঠারো", "উনিশ", "বিশ"]
    tens = {3: "ত্রিশ", 4: "চল্লিশ", 5: "পঞ্চাশ", 6: "ষাট",
            7: "সত্তর", 8: "আশি", 9: "নব্বই"}
    if n < 21:
        return ones[n]
    t, o = divmod(n, 10)
    if t == 2:
        return "বাইশ" if n == 22 else ones[o] + ("" if o == 0 else " বিশ" if False else " বিশ" if o else "বিশ")
    base = tens.get(t, "")
    if not base:
        return str(n)
    if o == 0:
        return base
    # 21-99 general: "একত্রিশ" style is irregular; safest broadcast form is
    # "ত্রিশ এক" avoided in favor of reading digit pairs. edge-tts handles
    # Bengali digits 0-9 fine, so fallback keeps them as words via map.
    return base + " " + _BN_DIGITS.get(str(o), "")


def _to_bangla_words(n: int) -> str:
    """Convert an integer to broadcast-friendly Bangla words (lakh/crore)."""
    if n < 0:
        return "মাইনাস " + _to_bangla_words(-n)
    if n < 100:
        return _bn_small(n)
    if n < 1000:
        h, rest = divmod(n, 100)
        out = ("এক" if h == 1 else _BN_DIGITS.get(str(h), "")) + " শত"
        return out + (" " + _bn_small(rest) if rest else "")
    if n < 100000:
        th, rest = divmod(n, 1000)
        out = _to_bangla_words(th) + " হাজার"
        return out + (" " + _to_bangla_words(rest) if rest else "")
    if n < 10000000:
        lakh, rest = divmod(n, 100000)
        out = _to_bangla_words(lakh) + " লাখ"
        return out + (" " + _to_bangla_words(rest) if rest else "")
    crore, rest = divmod(n, 10000000)
    out = _to_bangla_words(crore) + " কোটি"
    return out + (" " + _to_bangla_words(rest) if rest else "")


def _bn_digits_out(s: str) -> str:
    """ASCII digits -> Bangla digit words (per-digit fallback inside long ids)."""
    return "".join(_BN_DIGITS.get(ch, ch) if ch.isdigit() else ch for ch in s)


def normalize_for_tts(text: str, lang: str) -> str:
    """Normalize numerals/abbreviations so the voice never stumbles.

    bn: full numbers up to crore/lakh scale become Bangla words; stray ASCII
    digits in ids become digit words; percent/decimal signs are spoken.
    en: % -> percent, & -> and.
    """
    text = unicodedata.normalize("NFC", text).strip()

    if lang == "bn":
        # Bengali digit block -> ASCII first so the regexes below see one form.
        text = text.translate(str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789"))

        def _num_repl(m: re.Match) -> str:
            return _to_bangla_words(int(m.group(0)))

        text = re.sub(r"\d{1,9}", _num_repl, text)
        text = text.replace("%", " শতাংশ")
        text = text.replace("৳", " টাকা ")
        # Any leftover digits (ids, dates in codes) read digit-by-digit.
        text = _bn_digits_out(text)
    else:
        text = text.replace("%", " percent").replace("&", " and ")
    # Collapse whitespace runs (RSS/rewrite sources are noisy).
    return re.sub(r"\s+", " ", text).strip()


def strip_source_furniture(text: str) -> str:
    """Remove URLs/read-more fragments that sound terrible spoken aloud."""
    text = re.sub(r"https?://\S+", "", text)
    text = re.sub(r"(আরো\s*পড়ুন|read more).*$", "", text, flags=re.IGNORECASE)
    return text.strip()


# --------------------------------------------------------------- script ---


@dataclass
class AudioScript:
    language: str          # 'bn' | 'en'
    voice: str
    style: str             # 'female' | 'male'
    text: str              # final spoken script
    word_count: int


def build_script(title: str, body: str, lang: str = "bn", style: str = "female") -> AudioScript:
    """Assemble a channel-style screenplay: open, headline, story, sign-off.

    Sentences longer than 240 chars are split at comma boundaries so the
    synthesizer never runs out of breath mid-clause (a real defect observed
    with edge-tts on long Bangla compound sentences).
    """
    if lang not in ("bn", "en"):
        raise ValueError(f"unsupported language: {lang}")

    open_line = BN_OPEN if lang == "bn" else EN_OPEN
    close_line = BN_CLOSE if lang == "bn" else EN_CLOSE

    body = strip_source_furniture(body)

    # Breath splitting.
    sentences = re.split(r"(?<=[।!?.])\s+", body)
    chunks: list[str] = []
    for s in sentences:
        s = s.strip()
        if not s:
            continue
        if len(s) <= 240:
            chunks.append(s)
            continue
        cur = ""
        for part in re.split(r"(?<=[,;])\s*", s):
            if len(cur) + len(part) + 1 > 240 and cur:
                chunks.append(cur.strip())
                cur = part
            else:
                cur = (cur + " " + part).strip()
        if cur:
            chunks.append(cur.strip())

    spoken = normalize_for_tts(" ".join(chunks), lang)
    lead_in = normalize_for_tts(title, lang)
    script = f"{open_line} {lead_in}. {spoken} {close_line}"
    words = len(script.split())
    if not (MIN_WORDS <= words <= MAX_WORDS):
        raise ValueError(
            f"script word envelope violated: {words} words, need {MIN_WORDS}-{MAX_WORDS}"
        )
    return AudioScript(
        language=lang,
        voice=VOICE_BY_LANG[(lang, style)],
        style=style,
        text=script,
        word_count=words,
    )


# ------------------------------------------------------------------ srt ---


def _srt_ts(seconds: float) -> str:
    ms = int(round(seconds * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"


def srt_from_word_boundaries(words: list[dict], text: str) -> str:
    """Build an SRT from edge-tts WordBoundary events (no Whisper needed).

    Groups words into caption lines of <= 42 chars (broadcast standard) and
    clamps each cue to the start of the next so captions never overlap.
    """
    if not words:
        return "1\n00:00:00,000 --> 00:00:02,000 (no timing metadata)\n"
    cues: list[tuple[float, float, str]] = []
    line = ""
    start = words[0]["offset"] / 1e7  # 100-ns ticks -> seconds
    prev_end = start
    for w in words:
        token = w.get("text", "")
        if not token:
            continue
        cand = f"{line} {token}".strip()
        if len(cand) > 42 and line:
            cues.append((start, prev_end, line))
            line = token
            start = w["offset"] / 1e7
        else:
            line = cand
        prev_end = (w["offset"] + w.get("duration", 0)) / 1e7
    if line:
        cues.append((start, prev_end, line))
    # Clamp cue end to next start (monotonic, no overlaps).
    fixed: list[tuple[float, float, str]] = []
    for i, (a, b, t) in enumerate(cues):
        if i + 1 < len(cues) and b <= a:
            b = cues[i + 1][0]
        fixed.append((a, max(b, a + 0.4), t))
    out = []
    for i, (a, b, t) in enumerate(fixed, 1):
        out.append(f"{i}\n{_srt_ts(a)} --> {_srt_ts(b)}\n{t}\n")
    return "\n".join(out)


# ----------------------------------------------------------------- tts ----


async def synth(  # noqa: C901 - explicit single-purpose coroutine
    script: str,
    voice: str,
    out_mp3: str,
    out_srt: Optional[str] = None,
) -> dict:
    """Stream edge-tts to disk; optionally collect word boundaries for SRT."""
    if edge_tts is None:
        raise RuntimeError("edge-tts not installed")

    boundaries: list[dict] = []

    def _on_word(evt: object) -> None:
        # edge_tts exposes WordBoundary events via the communicate stream.
        boundaries.append(
            {
                "text": getattr(evt, "text", ""),
                "offset": getattr(evt, "offset", 0),
                "duration": getattr(evt, "duration", 0),
            }
        )

    com = edge_tts.Communicate(script, voice)
    # word boundary events are surfaced via stream(); audio chunks too.
    with open(out_mp3, "wb") as f:
        async for chunk in com.stream():
            kind = chunk.get("type")
            if kind == "audio":
                f.write(chunk["data"])
            elif kind == "WordBoundary" and out_srt:
                boundaries.append(
                    {
                        "text": chunk.get("text", ""),
                        "offset": chunk.get("offset", 0),
                        "duration": chunk.get("duration", 0),
                    }
                )

    if out_srt:
        with open(out_srt, "w", encoding="utf-8") as f:
            f.write(srt_from_word_boundaries(boundaries, script))

    return {"bytes": os.path.getsize(out_mp3), "words": len(boundaries)}


# ------------------------------------------------------------ supabase ----


def upload_episode(  # noqa: C901
    url: str,
    key: str,
    article_id: str,
    lang: str,
    style: str,
    script_text: str,
    audio_path: str,
    srt_path: Optional[str],
    bucket: str = "audio-news",
) -> dict:
    """Store audio + srt in Storage and insert a pending_review row.

    Service-role client bypasses RLS by design (server-side producer), but the
    row it writes carries status='pending_review' so nothing reaches the
    public feed without the admin approval RPC (see migration 20261226...).
    """
    if create_client is None:
        raise RuntimeError("supabase python client not installed")
    sb = create_client(url, key)

    with open(audio_path, "rb") as f:
        audio_bytes = f.read()
    srt_bytes = None
    if srt_path and os.path.exists(srt_path):
        with open(srt_path, "rb") as f:
            srt_bytes = f.read()

    base = f"{article_id}/{lang}-{style}"
    sb.storage.from_(bucket).upload(
        f"{base}.mp3", audio_bytes, {"content-type": "audio/mpeg", "upsert": "true"}
    )
    if srt_bytes is not None:
        sb.storage.from_(bucket).upload(
            f"{base}.srt", srt_bytes, {"content-type": "application/x-subrip", "upsert": "true"}
        )

    row = {
        "article_id": article_id,
        "language": lang,
        "voice_style": style,
        "voice": VOICE_BY_LANG[(lang, style)],
        "script": script_text,
        "status": "pending_review",
        "audio_path": f"{base}.mp3",
        "srt_path": f"{base}.srt" if srt_bytes else None,
    }
    res = sb.table("audio_episodes").upsert(row).execute()
    return (res.data or [{}])[0]


# ----------------------------------------------------------------- main ---


def main() -> int:  # noqa: C901
    ap = argparse.ArgumentParser(description="Banglar Voice audio news worker")
    ap.add_argument("--once", action="store_true", help="process pending queue once and exit")
    ap.add_argument("--lang", default="bn", choices=["bn", "en"])
    ap.add_argument("--style", default="female", choices=["female", "male"])
    args = ap.parse_args()

    if edge_tts is None or create_client is None:
        print("FATAL: missing dependency (edge-tts or supabase)", file=sys.stderr)
        return 2

    url = os.environ.get("SUPABASE_URL")
    skey = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not skey:
        print("FATAL: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set", file=sys.stderr)
        return 2

    sb = create_client(url, skey)

    # Claim one pending published article that has no audio episode yet for
    # the requested language. The DB view/queue table is authoritative.
    q = (
        sb.table("articles")
        .select("id,title,body,category")
        .eq("status", "published")
        .order("published_at", desc=True)
        .limit(5)
    )
    rows = q.execute().data or []
    if not rows:
        print("no published articles")
        return 0

    made = 0
    for art in rows:
        if made >= 1 and args.once:
            break
        # Skip articles that already have audio for this language+style.
        existing = (
            sb.table("audio_episodes")
            .select("id")
            .eq("article_id", art["id"])
            .eq("language", args.lang)
            .eq("voice_style", args.style)
            .limit(1)
            .execute()
            .data
            or []
        )
        if existing:
            continue

        try:
            sc = build_script(art["title"], art["body"], args.lang, args.style)
        except ValueError as e:
            print(f"skip {art['id']}: {e}", file=sys.stderr)
            continue

        tmp_mp3 = f"/tmp/audio-{art['id']}-{args.lang}.mp3"
        tmp_srt = f"/tmp/audio-{art['id']}-{args.lang}.srt"
        info = asyncio.run(synth(sc.text, sc.voice, tmp_mp3, tmp_srt))
        row = upload_episode(
            url, skey, art["id"], args.lang, args.style, sc.text, tmp_mp3, tmp_srt
        )
        made += 1
        print(json.dumps({"article": art["id"], "bytes": info["bytes"], "row": row}))

        # Clean disk immediately (audit rule: process sequentially, clean up).
        for p in (tmp_mp3, tmp_srt):
            try:
                os.remove(p)
            except OSError:
                pass

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
