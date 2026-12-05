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
