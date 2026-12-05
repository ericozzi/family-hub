import base64
import hashlib
import hmac
import json
import os
import time
from dataclasses import dataclass

SESSION_COOKIE = "family_hub_session"
STATE_COOKIE = "family_hub_google_state"
SESSION_TTL_SECONDS = 60 * 60 * 24 * 14


@dataclass(frozen=True)
class Session:
    user_id: str
    email: str
    role: str


def _secret() -> bytes:
    value = os.getenv("SESSION_SECRET", "")
    if len(value) < 32:
        raise RuntimeError("SESSION_SECRET must contain at least 32 characters")
    return value.encode()


def _encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode()


def _decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def create_session(session: Session) -> str:
    payload = _encode(json.dumps({
        "userId": session.user_id,
        "email": session.email,
        "role": session.role,
        "expiresAt": int(time.time()) + SESSION_TTL_SECONDS,
    }, separators=(",", ":")).encode())
    signature = _encode(hmac.new(_secret(), payload.encode(), hashlib.sha256).digest())
    return f"{payload}.{signature}"


def verify_session(value: str | None) -> Session | None:
    if not value or "." not in value:
        return None
    payload, signature = value.split(".", 1)
    expected = _encode(hmac.new(_secret(), payload.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(signature, expected):
        return None
    try:
        data = json.loads(_decode(payload))
    except (ValueError, json.JSONDecodeError):
        return None
    if (
        not data.get("userId")
        or not data.get("email")
        or data.get("role") not in {"admin", "user"}
        or not data.get("expiresAt")
        or data["expiresAt"] < time.time()
    ):
        return None
    return Session(data["userId"], data["email"], data["role"])
