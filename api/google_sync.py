import os
import time
import uuid
from datetime import datetime, timedelta, timezone

from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build

from .db import WORKSPACE_ID, connection
from .secrets import decrypt_secret, encrypt_secret


def _calendar(row):
    credentials = Credentials(
        token=decrypt_secret(row["access_token"]),
        refresh_token=decrypt_secret(row["refresh_token"]),
        token_uri="https://oauth2.googleapis.com/token",
        client_id=os.getenv("GOOGLE_CLIENT_ID"),
        client_secret=os.getenv("GOOGLE_CLIENT_SECRET"),
    )
    return build("calendar", "v3", credentials=credentials, cache_discovery=False)


def _webhook_address() -> str:
    value = os.getenv("GOOGLE_WEBHOOK_URL") or f"{os.getenv('APP_URL', '')}/api/google/notifications"
    if not value.startswith("https://"):
        raise RuntimeError("GOOGLE_WEBHOOK_URL or APP_URL must be an HTTPS URL for Google Calendar notifications")
    return value


def _save_event(cur, source_id: str, event: dict) -> int:
    event_id = event.get("id")
    if not event_id:
        return 0
    if event.get("status") == "cancelled" or event.get("eventType") == "workingLocation":
        cur.execute("DELETE FROM calendar_events WHERE source_id = %s AND provider_event_id = %s", (source_id, event_id))
        return 1
    start, end, title = event.get("start"), event.get("end"), event.get("summary")
    if not start or not end or not title:
        return 0
    all_day = "date" in start
    starts_at = start.get("dateTime") or f"{start['date']}T00:00:00Z"
    ends_at = end.get("dateTime") or f"{end['date']}T00:00:00Z"
    cur.execute(
        """INSERT INTO calendar_events
           (id, source_id, provider_event_id, title, description, location, starts_at, ends_at, all_day, status, event_type)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
           ON CONFLICT (source_id, provider_event_id) DO UPDATE SET
             title=EXCLUDED.title, description=EXCLUDED.description, location=EXCLUDED.location,
             starts_at=EXCLUDED.starts_at, ends_at=EXCLUDED.ends_at, all_day=EXCLUDED.all_day,
             status=EXCLUDED.status, event_type=EXCLUDED.event_type, updated_at=now()""",
        (str(uuid.uuid4()), source_id, event_id, title, event.get("description"),
         event.get("location"), starts_at, ends_at, all_day, event.get("status", "confirmed"),
         event.get("eventType", "default")),
    )
    return 1


def _ensure_watch(cur, calendar, source: dict) -> None:
    if not source["watch_supported"]:
        return
    expiration = source.get("watch_expiration")
    if expiration and expiration.timestamp() > time.time() + 3600:
        return
    if source.get("watch_channel_id") and source.get("watch_resource_id"):
        try:
            calendar.channels().stop(body={
                "id": source["watch_channel_id"], "resourceId": source["watch_resource_id"]
            }).execute()
        except Exception:
            pass
    token = str(uuid.uuid4())
    result = calendar.events().watch(
        calendarId=source["provider_calendar_id"],
        body={
            "id": str(uuid.uuid4()), "type": "web_hook", "address": _webhook_address(),
            "token": token, "expiration": str(int((time.time() + 6 * 86400) * 1000)),
        },
    ).execute()
    if not result.get("id") or not result.get("resourceId") or not result.get("expiration"):
        raise RuntimeError(f"Google did not return a complete watch channel for {source['provider_calendar_id']}")
    cur.execute(
        """UPDATE calendar_sources SET watch_channel_id=%s, watch_resource_id=%s,
           watch_channel_token=%s, watch_expiration=to_timestamp(%s / 1000.0), sync_error=NULL
           WHERE id=%s""",
        (result["id"], result["resourceId"], token, result["expiration"], source["id"]),
    )


def _sync_source(cur, calendar, source: dict, force_full: bool = False) -> int:
    if not force_full and not source["sync_token"] and source["last_synced_at"]:
        try:
            _ensure_watch(cur, calendar, source)
        except Exception as error:
            if "Push notifications are not supported" not in str(error):
                raise
            cur.execute("UPDATE calendar_sources SET watch_supported=false, sync_error=NULL WHERE id=%s", (source["id"],))
        return 0
    page_token, next_token, count = None, None, 0
    try:
        while True:
            params = {"calendarId": source["provider_calendar_id"], "maxResults": 2500,
                      "pageToken": page_token, "showDeleted": True, "singleEvents": True}
            if source["sync_token"]:
                params["syncToken"] = source["sync_token"]
            else:
                params["timeMin"] = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
                params["timeMax"] = (datetime.now(timezone.utc) + timedelta(days=366)).isoformat()
                params["orderBy"] = "startTime"
            response = calendar.events().list(**params).execute()
            for event in response.get("items", []):
                count += _save_event(cur, source["id"], event)
            page_token = response.get("nextPageToken")
            next_token = response.get("nextSyncToken", next_token)
            if not page_token:
                break
        if source["sync_token"] and not next_token:
            raise RuntimeError(f"Google did not return a sync token for {source['provider_calendar_id']}")
        cur.execute("UPDATE calendar_sources SET sync_token=%s, last_synced_at=now(), sync_error=NULL WHERE id=%s",
                    (next_token, source["id"]))
        try:
            _ensure_watch(cur, calendar, {**source, "sync_token": next_token})
        except Exception as error:
            if "Push notifications are not supported" not in str(error):
                raise
            cur.execute("UPDATE calendar_sources SET watch_supported=false, sync_error=NULL WHERE id=%s", (source["id"],))
        return count
    except Exception as error:
        cur.execute("UPDATE calendar_sources SET sync_error=%s WHERE id=%s", (str(error), source["id"]))
        raise


def sync_all_connections() -> dict:
    result = {"events": 0, "sources": 0, "errors": []}
    with connection() as conn:
        with conn.cursor() as cur:
            cur.execute("""SELECT id, access_token, refresh_token, expiry_date
                           FROM calendar_connections WHERE workspace_id=%s""", (WORKSPACE_ID,))
            for row in cur.fetchall():
                connection_row = dict(zip(("id", "access_token", "refresh_token", "expiry_date"), row))
                try:
                    calendar = _calendar(connection_row)
                    calendars = calendar.calendarList().list(showDeleted=False).execute().get("items", [])
                    for item in calendars:
                        if not item.get("id") or not item.get("summary"):
                            continue
                        cur.execute(
                            """INSERT INTO calendar_sources (id, connection_id, provider_calendar_id, name, color)
                               VALUES (%s,%s,%s,%s,%s)
                               ON CONFLICT (connection_id, provider_calendar_id) DO UPDATE
                               SET name=EXCLUDED.name, color=EXCLUDED.color
                               RETURNING id, connection_id, provider_calendar_id, sync_token,
                                 watch_channel_id, watch_resource_id, watch_channel_token,
                                 watch_expiration, watch_supported, last_synced_at""",
                            (str(uuid.uuid4()), connection_row["id"], item["id"], item["summary"], item.get("backgroundColor")),
                        )
                        values = cur.fetchone()
                        keys = ("id", "connection_id", "provider_calendar_id", "sync_token",
                                "watch_channel_id", "watch_resource_id", "watch_channel_token",
                                "watch_expiration", "watch_supported", "last_synced_at")
                        source = dict(zip(keys, values))
                        result["sources"] += 1
                        result["events"] += _sync_source(cur, calendar, source)
                except Exception as error:
                    result["errors"].append(str(error))
        conn.commit()
    return result


def sync_source_by_channel(channel_id: str, resource_id: str, token: str) -> int:
    with connection() as conn:
        row = conn.execute(
            """SELECT s.id,s.connection_id,s.provider_calendar_id,s.sync_token,
                      s.watch_channel_id,s.watch_resource_id,s.watch_channel_token,
                      s.watch_expiration,s.watch_supported,s.last_synced_at,
                      c.access_token,c.refresh_token,c.expiry_date
               FROM calendar_sources s JOIN calendar_connections c ON c.id=s.connection_id
               WHERE c.workspace_id=%s AND s.watch_channel_id=%s
                 AND s.watch_resource_id=%s AND s.watch_channel_token=%s""",
            (WORKSPACE_ID, channel_id, resource_id, token),
        ).fetchone()
        if not row:
            raise RuntimeError("Unknown Google Calendar notification channel")
        keys = ("id", "connection_id", "provider_calendar_id", "sync_token",
                "watch_channel_id", "watch_resource_id", "watch_channel_token",
                "watch_expiration", "watch_supported", "last_synced_at",
                "access_token", "refresh_token", "expiry_date")
        source = dict(zip(keys, row))
        count = _sync_source(conn.cursor(), _calendar(source), source, True)
        conn.commit()
        return count
