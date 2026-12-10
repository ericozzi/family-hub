from api.google_sync import _save_event


class FakeCursor:
    def __init__(self):
        self.calls = []

    def execute(self, query, params):
        self.calls.append((query, params))


def test_save_event_upserts_non_cancelled_event():
    cursor = FakeCursor()
    count = _save_event(cursor, "source-id", {
        "id": "event-id",
        "summary": "Appointment",
        "start": {"dateTime": "2026-12-05T10:00:00Z"},
        "end": {"dateTime": "2026-12-05T11:00:00Z"},
        "status": "confirmed",
    })
    assert count == 1
    assert len(cursor.calls) == 1
    assert cursor.calls[0][1][1:4] == ("source-id", "event-id", "Appointment")


def test_save_event_deletes_cancelled_event():
    cursor = FakeCursor()
    count = _save_event(cursor, "source-id", {"id": "event-id", "status": "cancelled"})
    assert count == 1
    assert "DELETE FROM calendar_events" in cursor.calls[0][0]


def test_save_event_deletes_working_location_event():
    cursor = FakeCursor()
    count = _save_event(cursor, "source-id", {
        "id": "event-id",
        "eventType": "workingLocation",
        "summary": "Home",
        "start": {"date": "2026-12-05"},
        "end": {"date": "2026-12-06"},
    })
    assert count == 1
    assert "DELETE FROM calendar_events" in cursor.calls[0][0]
