from datetime import date, datetime, timezone
from io import BytesIO

from fastapi.testclient import TestClient
from pypdf import PdfReader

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


def test_daily_report_groups_assigned_and_unassigned_tasks():
    tasks = [
        {"title": "Dishes", "ownerName": "Alex"},
        {"title": "Trash", "ownerName": None},
        {"title": "Laundry", "ownerName": "Alex"},
    ]
    groups = main._group_daily_report_tasks(tasks)
    assert list(groups) == ["Alex", "Unassigned"]
    assert [task["title"] for task in groups["Alex"]] == ["Dishes", "Laundry"]
    assert [task["title"] for task in groups["Unassigned"]] == ["Trash"]


def test_daily_report_orders_tasks_by_due_time():
    tasks = [
        {"title": "Specific", "ownerName": "Alex", "dueBy": "2026-12-09"},
        {"title": "Anytime", "ownerName": "Alex", "dueBy": None},
        {"title": "Bedtime", "ownerName": "Alex", "dueBy": "bedtime"},
        {"title": "Morning", "ownerName": "Alex", "dueBy": "morning"},
        {"title": "Dinner", "ownerName": "Alex", "dueBy": "dinner"},
    ]
    groups = main._group_daily_report_tasks(tasks)
    assert [task["title"] for task in groups["Alex"]] == [
        "Morning", "Dinner", "Bedtime", "Anytime", "Specific"
    ]


def test_daily_report_is_text_based_pdf():
    content = main._build_daily_report_pdf(
        date(2026, 12, 9),
        "Family Hub",
        "America/Chicago",
        [{"title": "Dishes", "ownerName": "Alex", "status": "pending",
          "dueBy": None, "rewardCents": None, "description": None}],
        [{"title": "School", "startsAt": datetime(2026, 12, 9, 15, tzinfo=timezone.utc),
          "endsAt": datetime(2026, 12, 9, 16, tzinfo=timezone.utc), "allDay": False,
          "calendarName": "Family", "location": "123 Main Street"}],
    )
    assert content.startswith(b"%PDF-")
    assert b"Family Hub" in content
    assert b"Dishes" in content
    assert b"Location" not in content
    assert b"123 Main Street" not in content
    assert content.count(b"/Type /Page\n") == 1


def test_daily_report_renders_markdown_notes_before_jobs():
    content = main._build_daily_report_pdf(
        date(2026, 12, 9),
        "Family Hub",
        "America/Chicago",
        [{"title": "Dishes", "ownerName": "Alex", "status": "pending",
          "dueBy": None, "rewardCents": None, "description": None}],
        [],
        "# This week's notes\n\n**Remember:**\n\n| Aiden | Benjamin | Madeleine ||:---:|:---:|:---:||2|2|2|\n\n- Check supplies",
    )
    text = "\n".join(page.extract_text() or "" for page in PdfReader(BytesIO(content)).pages)
    assert "TASK NOTES" in text
    assert "This week's notes" in text
    assert "Remember:" in text
    assert "Aiden" in text and "Benjamin" in text and "Madeleine" in text
    assert "Check supplies" in text
    assert "|" not in text
    assert text.index("TASK NOTES") < text.index("JOBS BY OWNER") < text.index("Dishes")


def test_daily_report_markdown_notes_flow_across_pages():
    notes = "\n\n".join(f"## Note {index}\n\nA long note with **important** details." for index in range(80))
    content = main._build_daily_report_pdf(
        date(2026, 12, 9),
        "Family Hub",
        "America/Chicago",
        [{"title": "Dishes", "ownerName": "Alex", "status": "pending",
          "dueBy": None, "rewardCents": None, "description": None}],
        [],
        notes,
    )
    reader = PdfReader(BytesIO(content))
    text = "\n".join(page.extract_text() or "" for page in reader.pages)
    assert len(reader.pages) > 1
    assert "Note 79" in text
    assert "Dishes" in text


def test_daily_reports_can_be_combined_in_chronological_order():
    content = main._combine_daily_report_pdfs(
        [date(2026, 12, 9), date(2026, 12, 10)],
        "Family Hub",
        "America/Chicago",
        [
            ([{"title": "Wednesday job", "ownerName": "Alex", "status": "pending",
               "dueBy": None, "rewardCents": None, "description": None}], []),
            ([{"title": "Thursday job", "ownerName": "Alex", "status": "pending",
               "dueBy": None, "rewardCents": None, "description": None}], []),
        ],
    )
    assert content.startswith(b"%PDF-")
    assert content.count(b"/Type /Page\n") == 2
    assert content.find(b"Wednesday job") < content.find(b"Thursday job")


def test_daily_report_draws_checkboxes_and_paginates():
    assert len(main._report_checkbox().contents) == 1
    assert len(main._report_checkbox(checked=True).contents) == 3
    tasks = [
        {"title": "Pending job", "ownerName": "Alex", "status": "pending",
         "dueBy": "morning", "rewardCents": None, "requiredPeople": 1, "description": None},
        {"title": "Completed job", "ownerName": "Alex", "status": "completed",
         "dueBy": "noon", "rewardCents": None, "requiredPeople": 1, "description": None},
        {"title": "Skipped job", "ownerName": "Alex", "status": "skipped",
         "dueBy": "bedtime", "rewardCents": None, "requiredPeople": 1, "description": None},
    ] * 30
    content = main._build_daily_report_pdf(date(2026, 12, 9), "Family Hub", "America/Chicago", tasks, [])
    assert b"Status" not in content
    assert b"Details" not in content
    assert content.count(b"/Type /Page\n") > 1


def test_daily_report_has_empty_states():
    content = main._build_daily_report_pdf(date(2026, 12, 9), "Family Hub", "America/Chicago", [], [])
    assert b"No jobs scheduled for this day." in content
    assert b"No calendar events scheduled for this day." in content
    assert b"TASK NOTES" not in content


def test_daily_report_requires_authentication():
    response = TestClient(main.app).get("/api/reports/daily.pdf?date=2026-12-09")
    assert response.status_code == 401
