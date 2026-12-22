"""HMAC ticket verification. Mirrors shared/hifi-ticket.ts in the TemporalSync repo.

Format: v1.<expiresAtMs>.<nonce>.<base64url(HMAC-SHA256(secret, "ts-hifi-ticket-v1:<exp>.<nonce>"))>
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import time

TICKET_TTL_MS = 2 * 60 * 60 * 1000
SECRET_MIN_LENGTH = 32
_EXP_RE = re.compile(r"^\d{1,16}$")
_NONCE_RE = re.compile(r"^[A-Za-z0-9_-]{8,32}$")
_SIG_RE = re.compile(r"^[A-Za-z0-9_-]{16,128}$")


def _b64url_decode(value: str) -> bytes | None:
    if not _SIG_RE.match(value):
        return None
    try:
        return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    except (ValueError, TypeError):
        return None


def is_usable_secret(secret: str | None) -> bool:
    return isinstance(secret, str) and len(secret.strip()) >= SECRET_MIN_LENGTH


def verify_ticket(ticket: str, secret: str, now_ms: int | None = None) -> bool:
    if not is_usable_secret(secret) or not isinstance(ticket, str) or len(ticket) > 256:
        return False
    parts = ticket.split(".")
    if len(parts) != 4 or parts[0] != "v1":
        return False
    _, exp_str, nonce, sig = parts
    if not _EXP_RE.match(exp_str) or not _NONCE_RE.match(nonce):
        return False
    now = int(time.time() * 1000) if now_ms is None else now_ms
    expires_at = int(exp_str)
    if expires_at <= now or expires_at > now + TICKET_TTL_MS + 60_000:
        return False
    sig_bytes = _b64url_decode(sig)
    if sig_bytes is None:
        return False
    expected = hmac.new(
        secret.strip().encode("utf-8"),
        f"ts-hifi-ticket-v1:{exp_str}.{nonce}".encode("utf-8"),
        hashlib.sha256,
    ).digest()
    return hmac.compare_digest(expected, sig_bytes)
