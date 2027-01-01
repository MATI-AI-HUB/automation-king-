"""Non-blocking 6-second Telegram Personal Inbox HITL auto-approval gate.

Enforces Telegram API rules:
  - Uses the primary bot (TELEGRAM_BOT_TOKEN) to send each prepared photocard or
    video preview directly to the owner's personal Telegram inbox before public
    release (never relies on bot-to-bot messaging).
  - Resolves personal chat ID from TELEGRAM_ADMIN_CHAT_ID env var when set;
    otherwise automatically falls back to Telegram getChatAdministrators on
    TELEGRAM_CHANNEL_ID (preferring the non-bot channel creator/owner user ID).
  - Attaches inline buttons: [✅ Approve Now] and [❌ Reject].
  - Polls getUpdates for HITL_APPROVAL_TIMEOUT_SEC (default 6s, clamped 5..7s).
      * Reject clicked  -> edits preview status, returns approved=False ("rejected").
      * Approve clicked -> edits preview status, returns approved=True ("approved").
      * 6s timeout      -> edits preview status, returns approved=True ("auto_approved").
  - Fail-safe guarantee: if TELEGRAM_ADMIN_CHAT_ID cannot be resolved, API calls
    fail, or a webhook conflict (HTTP 409) occurs, logs a redacted warning and
    immediately returns approved=True ("fail_safe_approved") so publishing never stalls.

Zero external dependencies (Python stdlib only).
"""
import html
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_TIMEOUT_SEC = 6
MIN_TIMEOUT_SEC = 5
MAX_TIMEOUT_SEC = 7
DEFAULT_PUBLIC_CHANNEL = "@banglarvoice"

_RESOLVED_ADMIN_CACHE = {}


def _env(name, default=""):
    return os.environ.get(name, default).strip()


def redact_secret(text, secret=""):
    msg = str(text or "")
    if secret:
        msg = msg.replace(secret, "[REDACTED]")
    return re.sub(r"bot\d+:[A-Za-z0-9_-]{20,}", "bot[REDACTED]", msg)


def get_hitl_timeout_sec(override=None):
    raw = override if override is not None else _env("HITL_APPROVAL_TIMEOUT_SEC", str(DEFAULT_TIMEOUT_SEC))
    try:
        val = int(float(raw))
    except Exception:
        val = DEFAULT_TIMEOUT_SEC
    return max(MIN_TIMEOUT_SEC, min(MAX_TIMEOUT_SEC, val))


def _is_personal_chat_id(chat_id):
    """Telegram personal user IDs are positive integers (channels/groups are negative or @handle)."""
    s = str(chat_id or "").strip()
    return bool(s) and s.isdigit() and int(s) > 0


def _tg_call(bot_token, method, payload=None, timeout=10, multipart=None):
    url = f"https://api.telegram.org/bot{bot_token}/{method}"
    if multipart is not None:
        body, content_type = multipart
        headers = {"Content-Type": content_type}
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    elif payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    else:
        req = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
        return json.loads(raw) if raw else {}


def _build_multipart(fields, file_field=None, filename="preview.png", content_type="image/png", file_bytes=None):
    edge = "bvhitl" + os.urandom(10).hex()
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


def resolve_admin_chat_id(bot_token, channel_chat_id="", log_fn=print, tg_call=None):
    """Resolve owner's personal Telegram chat ID.

    Priority:
      1. TELEGRAM_ADMIN_CHAT_ID env var (if positive numeric user ID).
      2. Cached result from Telegram getChatAdministrators(channel_chat_id).
      3. Live getChatAdministrators(channel_chat_id) preferring non-bot 'creator',
         then first non-bot 'administrator'.
    """
    explicit = _env("TELEGRAM_ADMIN_CHAT_ID")
    if _is_personal_chat_id(explicit):
        return explicit
    if explicit and explicit != str(channel_chat_id or "").strip():
        log_fn(f"HITL warning: TELEGRAM_ADMIN_CHAT_ID='{explicit}' is not a personal numeric user ID; trying getChatAdministrators")

    channel = str(channel_chat_id or _env("TELEGRAM_CHANNEL_ID") or DEFAULT_PUBLIC_CHANNEL).strip()
    cache_key = (bot_token[-10:] if bot_token else "", channel)
    if cache_key in _RESOLVED_ADMIN_CACHE:
        return _RESOLVED_ADMIN_CACHE[cache_key]

    if not bot_token or not channel:
        return ""

    call = tg_call or _tg_call
    try:
        res = call(bot_token, "getChatAdministrators", {"chat_id": channel}, timeout=10)
        admins = res.get("result") if isinstance(res, dict) else None
        if not isinstance(admins, list):
            return ""
        creator_id = ""
        fallback_admin_id = ""
        for entry in admins:
            if not isinstance(entry, dict):
                continue
            user = entry.get("user") or {}
            if user.get("is_bot"):
                continue
            uid = str(user.get("id") or "").strip()
            if not _is_personal_chat_id(uid):
                continue
            if entry.get("status") == "creator":
                creator_id = uid
                break
            if not fallback_admin_id:
                fallback_admin_id = uid
        resolved = creator_id or fallback_admin_id
        if resolved:
            _RESOLVED_ADMIN_CACHE[cache_key] = resolved
            log_fn(f"HITL resolved owner personal chat ID via getChatAdministrators ({resolved})")
        return resolved
    except Exception as e:
        log_fn("HITL getChatAdministrators warning:", redact_secret(e, bot_token)[:180])
        return ""


def _build_preview_caption(kind_label, title, summary="", article_url="", timeout_sec=6):
    lines = [
        f"<b>{html.escape(kind_label)}</b>",
        f"<b>{html.escape(str(title or '').strip()[:220])}</b>",
    ]
    clean_sum = str(summary or "").strip()
    if clean_sum:
        lines.append(html.escape(clean_sum[:260]))
    if article_url:
        lines.append(f"🔗 {html.escape(article_url)}")
    lines.append(f"\n⏱ Auto-approves in <b>{timeout_sec}s</b> if no action taken.")
    return "\n\n".join(lines)[:1024]


def _edit_preview_status(call, bot_token, chat_id, message_id, base_caption, status_line, is_photo, log_fn):
    updated_text = f"{base_caption}\n\n<b>{html.escape(status_line)}</b>"[:1024 if is_photo else 4096]
    payload = {
        "chat_id": chat_id,
        "message_id": message_id,
        "parse_mode": "HTML",
        "reply_markup": {"inline_keyboard": []},
    }
    try:
        if is_photo:
            payload["caption"] = updated_text
            call(bot_token, "editMessageCaption", payload, timeout=8)
        else:
            payload["text"] = updated_text
            call(bot_token, "editMessageText", payload, timeout=8)
    except Exception as e:
        log_fn("HITL edit status warning:", redact_secret(e, bot_token)[:140])


def request_hitl_approval(
    item_id,
    title,
    summary="",
    article_url="",
    kind="photocard",
    bot_token="",
    channel_chat_id="",
    admin_chat_id="",
    image_bytes=None,
    image_url=None,
    content_type="image/png",
    filename="preview.png",
    timeout_sec=None,
    log_fn=print,
    tg_call=None,
    sleep_fn=time.sleep,
    monotonic_fn=time.monotonic,
):
    """Send preview to owner's personal Telegram inbox and wait up to 6s for Approve/Reject.

    Always returns a dict:
      {
        "approved": bool,
        "status": "approved" | "auto_approved" | "rejected" | "fail_safe_approved",
        "reason": str,
        "admin_chat_id": str,
        "message_id": int | str | None,
        "waited_sec": float,
      }
    """
    enabled = _env("HITL_APPROVAL_ENABLED", "true").lower() != "false"
    if not enabled:
        return {
            "approved": True,
            "status": "fail_safe_approved",
            "reason": "HITL_APPROVAL_ENABLED=false",
            "admin_chat_id": "",
            "message_id": None,
            "waited_sec": 0.0,
        }

    wait_sec = get_hitl_timeout_sec(timeout_sec)
    token = str(bot_token or _env("TELEGRAM_BOT_TOKEN")).strip()
    channel = str(channel_chat_id or _env("TELEGRAM_CHANNEL_ID") or DEFAULT_PUBLIC_CHANNEL).strip()
    call = tg_call or _tg_call

    if not token:
        log_fn("HITL fail-safe: TELEGRAM_BOT_TOKEN missing; auto-approving to prevent stall")
        return {
            "approved": True,
            "status": "fail_safe_approved",
            "reason": "missing_bot_token",
            "admin_chat_id": "",
            "message_id": None,
            "waited_sec": 0.0,
        }

    owner_id = str(admin_chat_id or "").strip() if _is_personal_chat_id(admin_chat_id) else resolve_admin_chat_id(
        token, channel, log_fn=log_fn, tg_call=call
    )
    if not owner_id:
        log_fn(
            "HITL fail-safe: personal TELEGRAM_ADMIN_CHAT_ID unavailable "
            "(send /start to bot or set TELEGRAM_ADMIN_CHAT_ID); proceeding directly to publish"
        )
        return {
            "approved": True,
            "status": "fail_safe_approved",
            "reason": "missing_admin_chat_id",
            "admin_chat_id": "",
            "message_id": None,
            "waited_sec": 0.0,
        }

    # Snapshot update offset BEFORE sending preview so an instant button click is never skipped.
    next_offset = 0
    try:
        latest = call(token, "getUpdates", {"offset": -1, "limit": 1, "timeout": 0}, timeout=5)
        items = (latest or {}).get("result") or []
        if items and isinstance(items[-1], dict) and "update_id" in items[-1]:
            next_offset = int(items[-1]["update_id"]) + 1
    except urllib.error.HTTPError as e:
        if e.code == 409:
            log_fn("HITL fail-safe: bot webhook conflict (HTTP 409) prevents getUpdates polling; auto-approving")
            return {
                "approved": True,
                "status": "fail_safe_approved",
                "reason": "webhook_conflict_409",
                "admin_chat_id": owner_id,
                "message_id": None,
                "waited_sec": 0.0,
            }
        log_fn("HITL offset snapshot warning:", redact_secret(e, token)[:140])
    except Exception as e:
        log_fn("HITL offset snapshot warning:", redact_secret(e, token)[:140])

    safe_item_key = re.sub(r"[^A-Za-z0-9_-]", "", str(item_id or "item"))[:24] or "item"
    nonce = os.urandom(3).hex()
    approve_data = f"hitl_approve:{safe_item_key}:{nonce}"[:64]
    reject_data = f"hitl_reject:{safe_item_key}:{nonce}"[:64]

    kind_label = "🎬 Video Broadcast Preview" if kind == "video" else "📸 Photocard Preview"
    caption = _build_preview_caption(kind_label, title, summary=summary, article_url=article_url, timeout_sec=wait_sec)
    # Strip countdown notice when finalizing status edit
    base_caption = caption.rsplit("\n\n⏱", 1)[0]
    reply_markup = {
        "inline_keyboard": [[
            {"text": "✅ Approve Now", "callback_data": approve_data},
            {"text": "❌ Reject", "callback_data": reject_data},
        ]]
    }

    sent_msg = None
    is_photo = False
    try:
        if image_url:
            res = call(
                token,
                "sendPhoto",
                {
                    "chat_id": owner_id,
                    "photo": image_url,
                    "caption": caption,
                    "parse_mode": "HTML",
                    "reply_markup": reply_markup,
                },
                timeout=12,
            )
            sent_msg = (res or {}).get("result")
            is_photo = True
        elif image_bytes:
            mp = _build_multipart(
                {
                    "chat_id": owner_id,
                    "caption": caption,
                    "parse_mode": "HTML",
                    "reply_markup": json.dumps(reply_markup),
                },
                file_field="photo",
                filename=filename,
                content_type=content_type,
                file_bytes=image_bytes,
            )
            res = call(token, "sendPhoto", multipart=mp, timeout=15)
            sent_msg = (res or {}).get("result")
            is_photo = True
    except Exception as e:
        log_fn("HITL sendPhoto preview failed, falling back to text preview:", redact_secret(e, token)[:160])

    if not sent_msg:
        try:
            res = call(
                token,
                "sendMessage",
                {
                    "chat_id": owner_id,
                    "text": caption,
                    "parse_mode": "HTML",
                    "disable_web_page_preview": False,
                    "reply_markup": reply_markup,
                },
                timeout=10,
            )
            sent_msg = (res or {}).get("result")
            is_photo = False
        except Exception as e:
            log_fn(
                "HITL fail-safe: unable to send inbox preview (did owner send /start to bot?); auto-approving:",
                redact_secret(e, token)[:180],
            )
            return {
                "approved": True,
                "status": "fail_safe_approved",
                "reason": "preview_send_failed",
                "admin_chat_id": owner_id,
                "message_id": None,
                "waited_sec": 0.0,
            }

    message_id = (sent_msg or {}).get("message_id")
    started = monotonic_fn()
    deadline = started + wait_sec
    decision = None

    while True:
        remaining = deadline - monotonic_fn()
        if remaining <= 0:
            break
        poll_timeout = min(1, max(0, int(remaining)))
        iter_started = monotonic_fn()
        try:
            upd_res = call(
                token,
                "getUpdates",
                {
                    "offset": next_offset,
                    "limit": 20,
                    "timeout": poll_timeout,
                    "allowed_updates": ["callback_query"],
                },
                timeout=max(2.0, remaining + 1.5),
            )
        except urllib.error.HTTPError as e:
            if e.code == 409:
                log_fn("HITL fail-safe: getUpdates HTTP 409 webhook conflict; auto-approving")
                waited = round(max(0.0, monotonic_fn() - started), 2)
                if message_id is not None:
                    _edit_preview_status(
                        call, token, owner_id, message_id, base_caption,
                        "✅ Approved & Published", is_photo, log_fn,
                    )
                return {
                    "approved": True,
                    "status": "fail_safe_approved",
                    "reason": "webhook_conflict_409",
                    "admin_chat_id": owner_id,
                    "message_id": message_id,
                    "waited_sec": waited,
                }
            log_fn("HITL getUpdates warning:", redact_secret(e, token)[:140])
            sleep_fn(min(0.4, max(0.05, deadline - monotonic_fn())))
            continue
        except Exception as e:
            log_fn("HITL getUpdates warning:", redact_secret(e, token)[:140])
            sleep_fn(min(0.4, max(0.05, deadline - monotonic_fn())))
            continue

        updates = (upd_res or {}).get("result") or []
        for upd in updates:
            if not isinstance(upd, dict):
                continue
            uid = upd.get("update_id")
            if isinstance(uid, int) and uid >= next_offset:
                next_offset = uid + 1
            cb = upd.get("callback_query")
            if not isinstance(cb, dict):
                continue
            cb_from = str(((cb.get("from") or {}).get("id")) or "").strip()
            cb_data = str(cb.get("data") or "").strip()
            cb_id = str(cb.get("id") or "").strip()
            if cb_from != owner_id:
                continue
            if cb_data == approve_data:
                decision = ("approved", "manual_approve")
                if cb_id:
                    try:
                        call(token, "answerCallbackQuery", {"callback_query_id": cb_id, "text": "✅ Approved & Publishing"}, timeout=5)
                    except Exception:
                        pass
                break
            if cb_data == reject_data:
                decision = ("rejected", "manual_reject")
                if cb_id:
                    try:
                        call(token, "answerCallbackQuery", {"callback_query_id": cb_id, "text": "❌ Rejected — Cancelled"}, timeout=5)
                    except Exception:
                        pass
                break
        if decision is not None:
            break
        if poll_timeout == 0 or (monotonic_fn() - iter_started) < 0.1:
            sleep_fn(min(0.35, max(0.0, deadline - monotonic_fn())))

    waited = round(max(0.0, monotonic_fn() - started), 2)

    if decision == ("rejected", "manual_reject"):
        if message_id is not None:
            _edit_preview_status(
                call, token, owner_id, message_id, base_caption,
                "❌ Rejected — Publishing Aborted", is_photo, log_fn,
            )
        log_fn(f"HITL REJECTED by owner in {waited}s (item={safe_item_key})")
        return {
            "approved": False,
            "status": "rejected",
            "reason": "manual_reject",
            "admin_chat_id": owner_id,
            "message_id": message_id,
            "waited_sec": waited,
        }

    if decision == ("approved", "manual_approve"):
        status_key, reason, status_label = "approved", "manual_approve", "✅ Approved & Published"
    else:
        status_key, reason, status_label = "auto_approved", "timeout_auto_approve", f"✅ Approved & Published (Auto {wait_sec}s)"

    if message_id is not None:
        _edit_preview_status(call, token, owner_id, message_id, base_caption, status_label, is_photo, log_fn)
    log_fn(f"HITL {status_key.upper()} in {waited}s (item={safe_item_key})")
    return {
        "approved": True,
        "status": status_key,
        "reason": reason,
        "admin_chat_id": owner_id,
        "message_id": message_id,
        "waited_sec": waited,
    }
