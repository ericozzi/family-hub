import json
import os
import uuid

from google.oauth2 import service_account
from googleapiclient.discovery import build

from .db import WORKSPACE_ID, connection

DIRECTORY_SCOPE = "https://www.googleapis.com/auth/admin.directory.user.readonly"


def _credentials():
    raw_credentials = os.getenv("GOOGLE_DIRECTORY_SERVICE_ACCOUNT_JSON", "").strip()
    admin_email = os.getenv("GOOGLE_DIRECTORY_ADMIN_EMAIL", "").strip()
    if not raw_credentials or not admin_email:
        raise RuntimeError(
            "Google Directory sync requires GOOGLE_DIRECTORY_SERVICE_ACCOUNT_JSON "
            "and GOOGLE_DIRECTORY_ADMIN_EMAIL."
        )
    try:
        service_account_info = json.loads(raw_credentials)
    except json.JSONDecodeError as error:
        raise RuntimeError("GOOGLE_DIRECTORY_SERVICE_ACCOUNT_JSON must be valid JSON.") from error
    return service_account.Credentials.from_service_account_info(
        service_account_info,
        scopes=[DIRECTORY_SCOPE],
        subject=admin_email,
    )


def sync_directory_users() -> dict[str, int]:
    domain = os.getenv("ALLOWED_DOMAIN", "example.com").strip().lower()
    service = build("admin", "directory_v1", credentials=_credentials(), cache_discovery=False)
    users: list[dict] = []
    page_token = None
    while True:
        request = service.users().list(
            domain=domain,
            projection="basic",
            maxResults=500,
            pageToken=page_token,
            fields="nextPageToken,users(id,primaryEmail,name(fullName),suspended,archived)",
        )
        result = request.execute()
        users.extend(result.get("users", []))
        page_token = result.get("nextPageToken")
        if not page_token:
            break

    active_subjects: list[str] = []
    active_count = 0
    suspended_count = 0
    with connection() as conn:
        for directory_user in users:
            email = (directory_user.get("primaryEmail") or "").strip().lower()
            subject = (directory_user.get("id") or "").strip()
            if not email or not subject:
                continue
            name = ((directory_user.get("name") or {}).get("fullName") or email).strip()
            active = not directory_user.get("suspended", False) and not directory_user.get("archived", False)
            active_subjects.append(subject)
            if active:
                active_count += 1
            else:
                suspended_count += 1
            row = conn.execute(
                "SELECT id FROM users WHERE google_subject=%s OR email=%s ORDER BY email LIMIT 1",
                (subject, email),
            ).fetchone()
            user_id = row[0] if row else str(uuid.uuid4())
            if row:
                conn.execute(
                    """UPDATE users SET google_subject=%s,email=%s,display_name=%s,active=%s,
                       role=CASE WHEN lower(email)=%s THEN 'admin' ELSE role END
                       WHERE id=%s""",
                    (subject, email, name, active, os.getenv("ADMIN_EMAIL", "").strip().lower(), user_id),
                )
            else:
                conn.execute(
                    """INSERT INTO users(id,google_subject,email,display_name,role,active)
                       VALUES(%s,%s,%s,%s,CASE WHEN lower(%s)=lower(%s) THEN 'admin' ELSE 'user' END,%s)""",
                    (user_id, subject, email, name, email, os.getenv("ADMIN_EMAIL", ""), active),
                )
            conn.execute(
                """INSERT INTO people(id,workspace_id,name) VALUES(%s,%s,%s)
                   ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name""",
                (user_id, WORKSPACE_ID, name),
            )
        if active_subjects:
            conn.execute(
                """UPDATE users SET active=false
                   WHERE lower(split_part(email,'@',2))=%s AND NOT (google_subject=ANY(%s))""",
                (domain, active_subjects),
            )
        else:
            conn.execute(
                "UPDATE users SET active=false WHERE lower(split_part(email,'@',2))=%s",
                (domain,),
            )
    return {"users": len(users), "active": active_count, "inactive": suspended_count}
