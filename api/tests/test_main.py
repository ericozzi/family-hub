from fastapi.testclient import TestClient

from api import main


def test_auth_session_without_cookie():
    client = TestClient(main.app)
    response = client.get("/api/auth/session")
    assert response.status_code == 200
    assert response.json() == {"authenticated": False, "email": None, "role": None}


def test_weather_rejects_invalid_coordinates():
    client = TestClient(main.app)
    response = client.get("/api/weather?latitude=91&longitude=0")
    assert response.status_code == 400
    assert response.json()["detail"] == "Valid latitude and longitude are required."


def test_health_reports_database_status(monkeypatch):
    class FakeConnection:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def execute(self, query):
            assert query == "SELECT 1"

    monkeypatch.setattr(main, "connection", lambda: FakeConnection())
    response = TestClient(main.app).get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok"}


def test_task_owner_and_rotation_order_is_preserved():
    assert main._ordered_person_ids("owner", ["first", "owner", "second", "first"]) == [
        "owner",
        "first",
        "second",
    ]


def test_secret_santa_assignment_is_a_derangement_and_avoids_recent_picks():
    assignment = main._secret_santa_assignment(
        ["a", "b", "c"],
        {"a": {"b"}, "b": {"c"}, "c": {"a"}},
    )
    assert set(assignment) == {"a", "b", "c"}
    assert set(assignment.values()) == {"a", "b", "c"}
    assert all(giver != recipient for giver, recipient in assignment.items())
    assert all(recipient not in {"a": {"b"}, "b": {"c"}, "c": {"a"}}[giver]
               for giver, recipient in assignment.items())


def test_secret_santa_email_body_uses_only_the_user_message():
    assignment = {"recipient_name": "Alex"}
    assert main._secret_santa_email_body(assignment, "Bring your wish list.") == (
        "You are Secret Santa for Alex.\n\nBring your wish list."
    )
