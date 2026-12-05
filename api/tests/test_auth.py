import time

import pytest

from api.auth import Session, create_session, verify_session


@pytest.fixture(autouse=True)
def session_secret(monkeypatch):
    monkeypatch.setenv("SESSION_SECRET", "test-session-secret-" + "x" * 32)


def test_session_round_trip():
    original = Session("user-id", "person@example.com", "admin")
    assert verify_session(create_session(original)) == original


def test_tampered_session_is_rejected():
    value = create_session(Session("user-id", "person@example.com", "user"))
    payload, signature = value.split(".")
    assert verify_session(f"{payload}x.{signature}") is None


def test_expired_session_is_rejected(monkeypatch):
    monkeypatch.setattr(time, "time", lambda: 2_000_000_000)
    value = create_session(Session("user-id", "person@example.com", "user"))
    monkeypatch.setattr(time, "time", lambda: 2_000_000_000 + 60 * 60 * 24 * 15)
    assert verify_session(value) is None
