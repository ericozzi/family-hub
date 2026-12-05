import base64
import hashlib
import os
import secrets

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def _key() -> bytes:
    value = os.getenv("SESSION_SECRET", "")
    if len(value) < 32:
        raise RuntimeError("SESSION_SECRET must contain at least 32 characters")
    return hashlib.sha256(value.encode()).digest()


def encrypt_secret(value: str) -> str:
    nonce = secrets.token_bytes(12)
    encrypted = AESGCM(_key()).encrypt(nonce, value.encode(), None)
    tag, body = encrypted[-16:], encrypted[:-16]
    encode = lambda item: base64.urlsafe_b64encode(item).rstrip(b"=").decode()
    return f"v1:{encode(nonce)}:{encode(tag)}:{encode(body)}"


def decrypt_secret(value: str) -> str:
    if not value.startswith("v1:"):
        raise ValueError("Unsupported encrypted secret format")
    _, nonce, tag, body = value.split(":")
    decode = lambda item: base64.urlsafe_b64decode(item + "=" * (-len(item) % 4))
    return AESGCM(_key()).decrypt(decode(nonce), decode(body) + decode(tag), None).decode()
