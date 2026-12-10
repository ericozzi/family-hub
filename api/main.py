import os
import re
import uuid
import logging
import random
import smtplib
from html import escape
from io import BytesIO
from email.message import EmailMessage
from datetime import date, datetime, timedelta
from typing import Annotated
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

import httpx
import docker
from docker.errors import DockerException
from fastapi import Cookie, FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
from google_auth_oauthlib.flow import Flow
from pydantic import BaseModel, Field
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.graphics.shapes import Drawing, Line, Rect
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from pypdf import PdfReader, PdfWriter

from .auth import SESSION_COOKIE, STATE_COOKIE, Session, create_session, verify_session
from .db import WORKSPACE_ID, connection
from .google_sync import sync_all_connections, sync_source_by_channel
from .google_directory import is_group_member, sync_directory_users
from .secrets import encrypt_secret

app = FastAPI(title="Family Hub API")
logger = logging.getLogger(__name__)
TASK_DUE_BY_PRESETS = {"morning", "noon", "afternoon", "dinner", "bedtime"}
GOOGLE_SIGN_IN_SCOPES = [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
]


def current_session(cookie: str | None) -> Session:
    session = verify_session(cookie)
    if not session:
        raise HTTPException(401, "Unauthorized")
    return session


def google_config(redirect_uri: str) -> dict:
    client_id, client_secret = os.getenv("GOOGLE_CLIENT_ID"), os.getenv("GOOGLE_CLIENT_SECRET")
    if not client_id or not client_secret:
        raise HTTPException(503, "Google OAuth is not configured.")
    return {"web": {"client_id": client_id, "client_secret": client_secret,
                    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                    "token_uri": "https://oauth2.googleapis.com/token",
                    "redirect_uris": [redirect_uri]}}


def set_session(response: Response, session: Session) -> None:
    response.set_cookie(SESSION_COOKIE, create_session(session), max_age=14 * 86400,
                        httponly=True, samesite="lax",
                        secure=os.getenv("COOKIE_SECURE") == "true" or os.getenv("APP_URL", "").startswith("https://"),
                        path="/")


@app.get("/api/health")
def health():
    try:
        with connection() as conn:
            conn.execute("SELECT 1")
        return {"status": "ok", "database": "ok"}
    except Exception:
        return JSONResponse({"status": "degraded", "database": "unavailable"}, status_code=503)


@app.get("/api/auth/session")
def auth_session(family_hub_session: Annotated[str | None, Cookie()] = None):
    session = verify_session(family_hub_session)
    return {"authenticated": bool(session), "email": session.email if session else None,
            "role": session.role if session else None}


@app.get("/api/apps")
def get_apps(family_hub_session: Annotated[str | None, Cookie()] = None):
    current_session(family_hub_session)
    try:
        containers = docker.from_env().containers.list(filters={"label": "family-hub.app=true"})
    except DockerException as error:
        logger.warning("Docker app discovery unavailable: %s", error)
        return {"apps": []}
    apps = []
    for container in containers:
        labels = container.labels
        url = labels.get("family-hub.app.url", "").strip()
        if not (url.startswith("/") or url.startswith("http://") or url.startswith("https://")):
            continue
        try:
            order = int(labels.get("family-hub.app.order", "1000") or "1000")
        except ValueError:
            order = 1000
        apps.append({
            "id": container.id[:12],
            "name": labels.get("family-hub.app.name", "").strip() or container.name.lstrip("/"),
            "url": url,
            "icon": labels.get("family-hub.app.icon", "apps").strip() or "apps",
            "order": order,
        })
    apps.sort(key=lambda app: (app["order"], app["name"].lower()))
    return {"apps": apps}


@app.get("/api/preview/users")
def preview_users(family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    if session.role != "admin":
        raise HTTPException(403, "Administrator access required")
    with connection() as conn:
        rows = _available_people(conn)
    return {"users": [{"id": str(row[0]), "name": row[1]} for row in rows]}


@app.post("/api/auth/logout")
def logout():
    response = RedirectResponse("/login", status_code=303)
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response


@app.get("/api/auth/google")
def google_login(response: Response):
    redirect_uri = os.getenv("GOOGLE_AUTH_REDIRECT_URI", "")
    if not redirect_uri:
        raise HTTPException(503, "Google OAuth is not configured.")
    flow = Flow.from_client_config(google_config(redirect_uri), scopes=GOOGLE_SIGN_IN_SCOPES)
    flow.redirect_uri = redirect_uri
    url, state = flow.authorization_url(access_type="offline", prompt="select_account")
    redirect = RedirectResponse(url)
    redirect.set_cookie(STATE_COOKIE, state, max_age=600, httponly=True, samesite="lax", path="/")
    return redirect


@app.get("/api/auth/google/callback")
async def google_callback(request: Request, code: str | None = None, state: str | None = None,
                          family_hub_google_state: Annotated[str | None, Cookie()] = None):
    if not state or state != family_hub_google_state:
        raise HTTPException(400, "Invalid Google sign-in state")
    if not code:
        raise HTTPException(400, "Missing Google authorization code")
    redirect_uri = os.getenv("GOOGLE_AUTH_REDIRECT_URI", "")
    flow = Flow.from_client_config(google_config(redirect_uri), scopes=GOOGLE_SIGN_IN_SCOPES, state=state)
    flow.redirect_uri = redirect_uri
    try:
        flow.fetch_token(code=code)
        async with httpx.AsyncClient() as client:
            profile_response = await client.get(
                "https://www.googleapis.com/oauth2/v2/userinfo",
                headers={"Authorization": f"Bearer {flow.credentials.token}"},
                timeout=15,
            )
            profile_response.raise_for_status()
            profile = profile_response.json()
    except Exception as error:
        logger.warning("Google sign-in exchange failed: %s: %s", type(error).__name__, str(error))
        raise HTTPException(400, "Google sign-in expired. Please start sign-in again.") from error
    email = (profile.get("email") or "").strip().lower()
    domain = os.getenv("ALLOWED_DOMAIN", "example.com").strip().lower()
    if not email or profile.get("verified_email") is not True or not email.endswith(f"@{domain}"):
        raise HTTPException(403, f"Only verified Google accounts from {domain} may access Family Hub.")
    try:
        allowed = is_group_member(email)
    except RuntimeError as error:
        raise HTTPException(503, str(error)) from error
    except Exception as error:
        logger.warning("Google group membership lookup failed: %s: %s", type(error).__name__, str(error))
        raise HTTPException(503, "Unable to verify Family Hub group membership.") from error
    if not allowed:
        raise HTTPException(403, "Only members of the household access group may access Family Hub.")
    admin_email = os.getenv("ADMIN_EMAIL", "").strip().lower()
    with connection() as conn:
        row = conn.execute(
            """INSERT INTO users (id, google_subject, email, display_name, role)
               VALUES (%s,%s,%s,%s,CASE WHEN %s <> '' AND %s=%s THEN 'admin' ELSE 'user' END)
               ON CONFLICT (email) DO UPDATE SET google_subject=EXCLUDED.google_subject,
                 display_name=EXCLUDED.display_name,
                 active=true,group_member=true,
                 role=CASE WHEN %s <> '' AND users.email=%s THEN 'admin' ELSE users.role END,
                 last_login_at=now()
               RETURNING id, email, role""",
            (str(uuid.uuid4()), profile["id"], email, (profile.get("name") or email).strip(),
             admin_email, email, admin_email,              admin_email, email),
        ).fetchone()
        conn.execute(
            """INSERT INTO people(id,workspace_id,name) VALUES(%s,%s,%s)
               ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name""",
            (row[0], WORKSPACE_ID, (profile.get("name") or email).strip()),
        )
    redirect = RedirectResponse("/dashboard")
    redirect.delete_cookie(STATE_COOKIE, path="/")
    set_session(redirect, Session(str(row[0]), row[1], row[2]))
    return redirect


@app.get("/api/events")
def events(request: Request, family_hub_session: Annotated[str | None, Cookie()] = None):
    current_session(family_hub_session)
    params = request.query_params
    one_day = params.get("date")
    from_date, to_date = params.get("from", one_day), params.get("to", one_day)
    if one_day:
        to_date = (date.fromisoformat(one_day) + timedelta(days=1)).isoformat()
    if not from_date or not to_date:
        raise HTTPException(400, "date or from/to must be YYYY-MM-DD")
    try:
        start, end = date.fromisoformat(from_date), date.fromisoformat(to_date)
    except ValueError as error:
        raise HTTPException(400, "date or from/to must be YYYY-MM-DD") from error
    if start >= end:
        raise HTTPException(400, "to must be after from")
    with connection() as conn:
        rows = conn.execute(
            """SELECT e.id, e.title, e.starts_at, e.ends_at, e.all_day, s.name, s.color, e.location
               FROM calendar_events e JOIN calendar_sources s ON s.id=e.source_id
               JOIN calendar_connections c ON c.id=s.connection_id JOIN workspaces w ON w.id=c.workspace_id
               WHERE c.workspace_id=%s AND s.visible=true AND e.status!='cancelled'
                 AND e.event_type!='workingLocation'
                 AND ((e.all_day=true AND e.starts_at < (%s::date::timestamp AT TIME ZONE 'UTC')
                       AND e.ends_at > (%s::date::timestamp AT TIME ZONE 'UTC'))
                   OR (e.all_day=false AND e.starts_at < (%s::date::timestamp AT TIME ZONE w.timezone)
                       AND e.ends_at > (%s::date::timestamp AT TIME ZONE w.timezone)))
               ORDER BY e.all_day DESC, e.starts_at""",
            (WORKSPACE_ID, end, start, end, start),
        ).fetchall()
    return {"events": [{"id": str(r[0]), "title": r[1], "startsAt": r[2], "endsAt": r[3],
                        "allDay": r[4], "calendarName": r[5], "color": r[6], "location": r[7]} for r in rows]}


def _group_daily_report_tasks(tasks: list[dict]) -> dict[str, list[dict]]:
    groups: dict[str, list[dict]] = {}
    for task in tasks:
        groups.setdefault(task["ownerName"] or "Unassigned", []).append(task)
    for owner_tasks in groups.values():
        owner_tasks.sort(key=_daily_report_task_sort_key)
    return dict(sorted(groups.items(), key=lambda item: (item[0] == "Unassigned", item[0].lower())))


def _daily_report_task_sort_key(task: dict) -> tuple:
    due_by = task.get("dueBy")
    preset_order = {"morning": 0, "noon": 1, "afternoon": 2, "dinner": 3, "bedtime": 4}
    if due_by in preset_order:
        return preset_order[due_by], "", task["title"].lower()
    if not due_by:
        return 5, "", task["title"].lower()
    try:
        return 6, date.fromisoformat(due_by), task["title"].lower()
    except ValueError:
        return 5, "", task["title"].lower()


def _daily_report_data(conn, report_date: date) -> tuple[str, str, str, list[dict], list[dict]]:
    workspace = conn.execute(
        "SELECT name,timezone FROM workspaces WHERE id=%s", (WORKSPACE_ID,)
    ).fetchone()
    if not workspace:
        raise HTTPException(500, "Workspace not found")
    workspace_name, timezone_name = workspace
    notes_row = conn.execute(
        "SELECT content FROM task_notes_documents WHERE workspace_id=%s", (WORKSPACE_ID,)
    ).fetchone()
    task_notes = notes_row[0] if notes_row else ""
    templates = conn.execute(
        """SELECT id,title,description,schedule_type,due_date,weekdays,assigned_person_ids,
                  created_at,reward_cents,required_people,due_by,rotate_on
           FROM task_templates WHERE workspace_id=%s AND active=true""", (WORKSPACE_ID,)
    ).fetchall()
    template_keys = ("id", "title", "description", "schedule_type", "due_date", "weekdays",
                     "assigned_person_ids", "created_at", "reward_cents", "required_people", "due_by", "rotate_on")
    template_rows = [dict(zip(template_keys, row)) for row in templates]
    _ensure_instances(conn.cursor(), template_rows, report_date, report_date + timedelta(days=1))
    task_rows = conn.execute(
        """SELECT i.id,i.status,t.title,t.description,t.due_by,t.reward_cents,t.required_people,
                  p.name
           FROM task_instances i
           JOIN task_templates t ON t.id=i.template_id
           LEFT JOIN people p ON p.id=i.assigned_person_id
           WHERE t.workspace_id=%s AND i.due_date=%s
           ORDER BY p.name NULLS FIRST,t.title""",
        (WORKSPACE_ID, report_date),
    ).fetchall()
    tasks = [{
        "id": str(row[0]), "status": row[1], "title": row[2], "description": row[3],
        "dueBy": row[4], "rewardCents": row[5], "requiredPeople": row[6],
        "ownerName": row[7],
    } for row in task_rows]
    end_date = report_date + timedelta(days=1)
    event_rows = conn.execute(
        """SELECT e.title,e.starts_at,e.ends_at,e.all_day,s.name
           FROM calendar_events e
           JOIN calendar_sources s ON s.id=e.source_id
           JOIN calendar_connections c ON c.id=s.connection_id
           JOIN workspaces w ON w.id=c.workspace_id
           WHERE c.workspace_id=%s AND s.visible=true AND e.status!='cancelled'
             AND e.event_type!='workingLocation'
             AND ((e.all_day=true AND e.starts_at < (%s::date::timestamp AT TIME ZONE 'UTC')
                   AND e.ends_at > (%s::date::timestamp AT TIME ZONE 'UTC'))
               OR (e.all_day=false AND e.starts_at < (%s::date::timestamp AT TIME ZONE w.timezone)
                   AND e.ends_at > (%s::date::timestamp AT TIME ZONE w.timezone)))
           ORDER BY e.all_day DESC,e.starts_at""",
        (WORKSPACE_ID, end_date, report_date, end_date, report_date),
    ).fetchall()
    events = [{
        "title": row[0], "startsAt": row[1], "endsAt": row[2], "allDay": row[3],
        "calendarName": row[4],
    } for row in event_rows]
    return workspace_name, timezone_name, task_notes or "", tasks, events


def _report_text(value: object) -> str:
    return str(value).encode("latin-1", "replace").decode("latin-1")


def _report_due_by_label(value: str) -> str:
    if value in TASK_DUE_BY_PRESETS:
        return value.capitalize()
    return f"Date: {value}" if value else "Anytime"


def _report_paragraph(value: object, style: ParagraphStyle) -> Paragraph:
    return Paragraph(escape(_report_text(value)).replace("\n", "<br/>"), style)


def _report_checkbox(checked: bool = False) -> Drawing:
    checkbox = Drawing(10, 10)
    checkbox.add(Rect(1, 1, 8, 8, strokeColor=colors.HexColor("#415f91"),
                     fillColor=None, strokeWidth=0.9))
    if checked:
        checkbox.add(Line(2.5, 5, 4.5, 2.8, strokeColor=colors.HexColor("#415f91"), strokeWidth=1.1))
        checkbox.add(Line(4.5, 2.8, 7.5, 7, strokeColor=colors.HexColor("#415f91"), strokeWidth=1.1))
    return checkbox


def _report_event_time(event: dict, timezone: ZoneInfo) -> str:
    if event["allDay"]:
        return "All day"
    starts_at = event["startsAt"].astimezone(timezone)
    ends_at = event["endsAt"].astimezone(timezone)
    return f"{starts_at:%-I:%M %p} - {ends_at:%-I:%M %p}"


def _report_page_header(document: canvas.Canvas, doc) -> None:
    document.saveState()
    document.setFillColor(colors.HexColor("#415f91"))
    document.setFont("Helvetica", 8)
    document.drawRightString(letter[0] - 0.3 * inch, 0.22 * inch, f"Page {doc.page}")
    document.restoreState()


def _report_markdown_inline(value: object) -> str:
    text = escape(_report_text(value))
    code_tokens: list[str] = []

    def preserve_code(match: re.Match[str]) -> str:
        code_tokens.append(f"<font name=\"Courier\">{match.group(1)}</font>")
        return f"@@REPORT_CODE_{len(code_tokens) - 1}@@"

    text = re.sub(r"`([^`]+)`", preserve_code, text)
    text = re.sub(r"\*\*([^*]+)\*\*|__([^_]+)__", lambda match: f"<b>{match.group(1) or match.group(2)}</b>", text)
    text = re.sub(r"\*([^*]+)\*|_([^_]+)_", lambda match: f"<i>{match.group(1) or match.group(2)}</i>", text)
    text = re.sub(
        r"\[([^\]]+)\]\((https?://[^)\s]+|mailto:[^)\s]+)\)",
        r'<link href="\2" color="#415f91">\1</link>',
        text,
    )
    for index, code in enumerate(code_tokens):
        text = text.replace(f"@@REPORT_CODE_{index}@@", code)
    return text


def _report_split_table_cells(line: str) -> list[str]:
    value = line.strip()
    if value.startswith("|"):
        value = value[1:]
    if value.endswith("|"):
        value = value[:-1]
    return [cell.strip() for cell in value.split("|")]


def _report_is_table_separator(line: str) -> bool:
    cells = _report_split_table_cells(line)
    return bool(cells) and all(re.fullmatch(r":?-{3,}:?", cell) for cell in cells)


def _report_markdown_flowables(source: str, width: float, styles: dict[str, ParagraphStyle]) -> list:
    normalized_source = source.replace("\r\n", "\n").replace("\r", "\n")
    if re.search(r":?-{3,}:?", normalized_source) and "||" in normalized_source:
        normalized_source = normalized_source.replace("||", "\n")
    lines = normalized_source.split("\n")
    flowables = []
    paragraph_lines: list[str] = []
    code_lines: list[str] | None = None

    def flush_paragraph() -> None:
        if paragraph_lines:
            flowables.append(Paragraph("<br/>".join(_report_markdown_inline(line) for line in paragraph_lines),
                                       styles["notes_body"]))
            paragraph_lines.clear()

    def table_alignment(separator: str) -> str:
        if separator.startswith(":") and separator.endswith(":"):
            return "CENTER"
        if separator.endswith(":"):
            return "RIGHT"
        return "LEFT"

    index = 0
    while index < len(lines):
        line = lines[index]
        if index + 1 < len(lines) and "|" in line and _report_is_table_separator(lines[index + 1]):
            flush_paragraph()
            headers = _report_split_table_cells(line)
            separators = _report_split_table_cells(lines[index + 1])
            rows: list[list[str]] = []
            index += 2
            while index < len(lines) and lines[index].strip() and "|" in lines[index]:
                rows.append(_report_split_table_cells(lines[index]))
                index += 1
            table_rows = [[
                Paragraph(_report_markdown_inline(header), styles["notes_table_header"])
                for header in headers
            ]]
            table_rows.extend([
                [
                    Paragraph(_report_markdown_inline(row[cell_index] if cell_index < len(row) else ""),
                              styles["notes_table_body"])
                    for cell_index in range(len(headers))
                ]
                for row in rows
            ])
            table_content_width = max(width - 10, 1)
            table = Table(table_rows, colWidths=[table_content_width / max(len(headers), 1)] * len(headers),
                          repeatRows=1, splitByRow=1, hAlign="LEFT")
            table_commands = [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f3f3fa")),
                ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#c4c6cf")),
                ("INNERGRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#c4c6cf")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]
            for cell_index, separator in enumerate(separators[:len(headers)]):
                table_commands.append(("ALIGN", (cell_index, 0), (cell_index, -1), table_alignment(separator)))
            table.setStyle(TableStyle(table_commands))
            flowables.extend([table, Spacer(1, 4)])
            continue
        if line.strip().startswith("```"):
            flush_paragraph()
            if code_lines is None:
                code_lines = []
            else:
                flowables.append(Paragraph("<br/>".join(_report_markdown_inline(line) for line in code_lines),
                                           styles["notes_code"]))
                code_lines = None
            index += 1
            continue
        if code_lines is not None:
            code_lines.append(line)
            index += 1
            continue
        if not line.strip():
            flush_paragraph()
            index += 1
            continue
        heading = re.fullmatch(r"(#{1,6})\s+(.+)", line.strip())
        if heading:
            flush_paragraph()
            flowables.append(Paragraph(_report_markdown_inline(heading.group(2)),
                                       styles["notes_heading"]))
            index += 1
            continue
        list_item = re.fullmatch(r"\s*([-*+]|\d+\.)\s+(.+)", line)
        if list_item:
            flush_paragraph()
            marker = list_item.group(1)
            bullet = marker if marker.endswith(".") else "•"
            flowables.append(Paragraph(
                f"{bullet} {_report_markdown_inline(list_item.group(2))}", styles["notes_list"]
            ))
            index += 1
            continue
        paragraph_lines.append(line.strip())
        index += 1
    flush_paragraph()
    if code_lines is not None:
        flowables.append(Paragraph("<br/>".join(_report_markdown_inline(line) for line in code_lines),
                                   styles["notes_code"]))
    return flowables


def _build_daily_report_pdf(
    report_date: date,
    workspace_name: str,
    timezone_name: str,
    tasks: list[dict],
    events: list[dict],
    task_notes: str = "",
) -> bytes:
    try:
        timezone = ZoneInfo(timezone_name)
    except Exception:
        timezone = ZoneInfo("UTC")
    output = BytesIO()
    document = SimpleDocTemplate(
        output,
        pagesize=letter,
        rightMargin=0.3 * inch,
        leftMargin=0.3 * inch,
        topMargin=0.3 * inch,
        bottomMargin=0.32 * inch,
        pageCompression=0,
        title=f"{workspace_name} daily report",
        author="Family Hub",
    )
    styles = getSampleStyleSheet()
    ink = colors.HexColor("#191b20")
    muted = colors.HexColor("#44474f")
    primary = colors.HexColor("#415f91")
    primary_container = colors.HexColor("#d6e3ff")
    surface_low = colors.HexColor("#f3f3fa")
    outline = colors.HexColor("#c4c6cf")
    completed_fill = colors.HexColor("#edf7ed")
    skipped_fill = colors.HexColor("#f1f3f4")
    story = []
    title_style = ParagraphStyle("ReportTitle", parent=styles["Title"], fontName="Helvetica-Bold",
                                 fontSize=15, leading=17, alignment=TA_CENTER, textColor=ink, spaceAfter=1)
    subtitle_style = ParagraphStyle("ReportSubtitle", parent=styles["Normal"], fontSize=7,
                                    leading=8, alignment=TA_CENTER, textColor=muted)
    section_style = ParagraphStyle("SectionHeading", parent=styles["Heading2"], fontName="Helvetica-Bold",
                                   fontSize=8.5, leading=10, textColor=colors.white, alignment=TA_LEFT)
    owner_style = ParagraphStyle("OwnerHeading", parent=styles["Heading3"], fontName="Helvetica-Bold",
                                 fontSize=8, leading=9, textColor=colors.HexColor("#284777"))
    body_style = ParagraphStyle("ReportBody", parent=styles["BodyText"], fontName="Helvetica",
                                fontSize=7, leading=8, textColor=ink)
    muted_style = ParagraphStyle("ReportMuted", parent=body_style, fontSize=6.5, leading=7.5, textColor=muted)
    empty_style = ParagraphStyle("ReportEmpty", parent=body_style, textColor=muted, italic=True)
    notes_heading_style = ParagraphStyle("ReportNotesHeading", parent=body_style, fontName="Helvetica-Bold",
                                         fontSize=9, leading=11, textColor=ink, spaceBefore=5, spaceAfter=2)
    notes_body_style = ParagraphStyle("ReportNotesBody", parent=body_style, fontSize=7.5, leading=9,
                                      spaceAfter=4)
    notes_list_style = ParagraphStyle("ReportNotesList", parent=notes_body_style, leftIndent=10,
                                      firstLineIndent=-7, spaceAfter=2)
    notes_code_style = ParagraphStyle("ReportNotesCode", parent=body_style, fontName="Courier",
                                      fontSize=6.5, leading=7.5, leftIndent=8, spaceAfter=4)
    notes_table_header_style = ParagraphStyle("ReportNotesTableHeader", parent=body_style,
                                              fontName="Helvetica-Bold", fontSize=7, leading=8)
    notes_table_body_style = ParagraphStyle("ReportNotesTableBody", parent=body_style,
                                            fontSize=7, leading=8)
    notes_styles = {
        "notes_heading": notes_heading_style,
        "notes_body": notes_body_style,
        "notes_list": notes_list_style,
        "notes_code": notes_code_style,
        "notes_table_header": notes_table_header_style,
        "notes_table_body": notes_table_body_style,
    }

    title_block = Table([[
        [_report_paragraph(f"{report_date:%A, %B %-d, %Y}", title_style),
         _report_paragraph(workspace_name, subtitle_style),
         _report_paragraph(f"Timezone: {timezone_name}", subtitle_style)],
    ]], colWidths=[document.width])
    title_block.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.white),
        ("BOX", (0, 0), (-1, -1), 0.8, outline),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.extend([title_block, Spacer(1, 5)])

    def section_heading(label: str) -> Table:
        heading = Table([[_report_paragraph(label, section_style)]], colWidths=[document.width])
        heading.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), primary),
            ("LEFTPADDING", (0, 0), (-1, -1), 10),
            ("RIGHTPADDING", (0, 0), (-1, -1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ]))
        return heading

    if task_notes.strip():
        story.append(section_heading("TASK NOTES"))
        story.append(Spacer(1, 5))
        story.extend(_report_markdown_flowables(task_notes, document.width, notes_styles))
        story.append(Spacer(1, 5))
    story.append(section_heading("JOBS BY OWNER"))
    grouped_tasks = _group_daily_report_tasks(tasks)
    if not grouped_tasks:
        story.append(Table([[_report_paragraph("No jobs scheduled for this day.", empty_style)]],
                           colWidths=[document.width],
                           style=TableStyle([("BOX", (0, 0), (-1, -1), 0.6, outline),
                                             ("BACKGROUND", (0, 0), (-1, -1), surface_low),
                                             ("PADDING", (0, 0), (-1, -1), 6)])))
    task_rows = [["", _report_paragraph("Due", muted_style), _report_paragraph("Job", muted_style)]]
    owner_row_indices: list[int] = []
    task_row_statuses: list[tuple[int, dict]] = []
    for owner, owner_tasks in grouped_tasks.items():
        owner_row_indices.append(len(task_rows))
        task_rows.append([
            _report_paragraph(f"{owner} · {len(owner_tasks)} job"
                              f"{'' if len(owner_tasks) == 1 else 's'}", owner_style),
            "",
            "",
        ])
        for task in owner_tasks:
            task_rows.append([
                _report_checkbox(task.get("status") == "completed"),
                _report_paragraph(_report_due_by_label(task.get("dueBy")), body_style),
                _report_paragraph(task.get("title", "Untitled job"), body_style),
            ])
            task_row_statuses.append((len(task_rows) - 1, task))
    if grouped_tasks:
        task_table = Table(task_rows, colWidths=[0.22 * inch, 0.95 * inch, document.width - 1.17 * inch],
                           repeatRows=1, splitByRow=1)
        task_style_commands = [
            ("BACKGROUND", (0, 0), (-1, 0), surface_low),
            ("BOX", (0, 0), (-1, -1), 0.6, outline),
            ("INNERGRID", (0, 0), (-1, -1), 0.35, outline),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 2),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
            ("ALIGN", (0, 1), (0, -1), "CENTER"),
        ]
        for row_index in owner_row_indices:
            task_style_commands.extend([
                ("SPAN", (0, row_index), (-1, row_index)),
                ("BACKGROUND", (0, row_index), (-1, row_index), primary_container),
                ("LEFTPADDING", (0, row_index), (-1, row_index), 7),
                ("TOPPADDING", (0, row_index), (-1, row_index), 3),
                ("BOTTOMPADDING", (0, row_index), (-1, row_index), 3),
            ])
        for row_index, task in task_row_statuses:
            fill = completed_fill if task.get("status") == "completed" else skipped_fill if task.get("status") == "skipped" else colors.white
            task_style_commands.append(("BACKGROUND", (0, row_index), (-1, row_index), fill))
        task_table.setStyle(TableStyle(task_style_commands))
        story.append(task_table)

    story.extend([Spacer(1, 5), section_heading("CALENDAR EVENTS")])
    if not events:
        story.append(Table([[_report_paragraph("No calendar events scheduled for this day.", empty_style)]],
                           colWidths=[document.width],
                           style=TableStyle([("BOX", (0, 0), (-1, -1), 0.6, outline),
                                             ("BACKGROUND", (0, 0), (-1, -1), surface_low),
                                             ("PADDING", (0, 0), (-1, -1), 6)])))
    else:
        event_rows = [[_report_paragraph("Time", muted_style), _report_paragraph("Event", muted_style),
                       _report_paragraph("Calendar", muted_style)]]
        for event in events:
            event_rows.append([
                _report_paragraph(_report_event_time(event, timezone), body_style),
                _report_paragraph(event["title"], body_style),
                _report_paragraph(event["calendarName"], body_style),
            ])
        event_table = Table(event_rows, colWidths=[1.15 * inch, 4.55 * inch, document.width - 5.7 * inch],
                            repeatRows=1, splitByRow=1)
        event_table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), surface_low),
            ("BOX", (0, 0), (-1, -1), 0.6, outline),
            ("INNERGRID", (0, 0), (-1, -1), 0.35, outline),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 5),
            ("RIGHTPADDING", (0, 0), (-1, -1), 5),
            ("TOPPADDING", (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ]))
        story.append(event_table)
    story.append(Spacer(1, 6))
    story.append(_report_paragraph(
        f"Generated {datetime.now(timezone).isoformat(timespec='minutes')}", muted_style
    ))
    document.build(story, onFirstPage=_report_page_header, onLaterPages=_report_page_header)
    return output.getvalue()


def _combine_daily_report_pdfs(
    report_dates: list[date],
    workspace_name: str,
    timezone_name: str,
    daily_reports: list[tuple],
) -> bytes:
    writer = PdfWriter()
    for report_date, daily_report in zip(report_dates, daily_reports):
        if len(daily_report) == 2:
            task_notes = ""
            tasks, events = daily_report
        else:
            task_notes, tasks, events = daily_report
        reader = PdfReader(BytesIO(_build_daily_report_pdf(
            report_date, workspace_name, timezone_name, tasks, events, task_notes
        )))
        for page in reader.pages:
            writer.add_page(page)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


@app.get("/api/reports/daily.pdf")
def daily_report(request: Request, family_hub_session: Annotated[str | None, Cookie()] = None):
    current_session(family_hub_session)
    report_date_text = request.query_params.get("date") or date.today().isoformat()
    try:
        report_date = date.fromisoformat(report_date_text)
    except ValueError as error:
        raise HTTPException(400, "date must be YYYY-MM-DD") from error
    try:
        day_count = int(request.query_params.get("days", "1"))
    except ValueError as error:
        raise HTTPException(400, "days must be a positive integer") from error
    if not 1 <= day_count <= 31:
        raise HTTPException(400, "days must be between 1 and 31")
    report_dates = [report_date + timedelta(days=index) for index in range(day_count)]
    with connection() as conn:
        daily_data = [_daily_report_data(conn, current_date) for current_date in report_dates]
    workspace_name, timezone_name = daily_data[0][:2]
    if day_count == 1:
        task_notes, tasks, events = daily_data[0][2:]
        content = _build_daily_report_pdf(
            report_date, workspace_name, timezone_name, tasks, events, task_notes
        )
    else:
        content = _combine_daily_report_pdfs(
            report_dates,
            workspace_name,
            timezone_name,
            [(data[2], data[3], data[4]) for data in daily_data],
        )
    filename = f"family-hub-{report_date.isoformat()}"
    if day_count > 1:
        filename += f"-through-{report_dates[-1].isoformat()}"
    return Response(
        content=content,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="{filename}.pdf"',
            "Cache-Control": "no-store",
        },
    )


@app.get("/api/calendars")
def calendars(family_hub_session: Annotated[str | None, Cookie()] = None):
    current_session(family_hub_session)
    with connection() as conn:
        rows = conn.execute(
            """SELECT s.id,s.name,s.color,s.visible,c.account_email FROM calendar_sources s
               JOIN calendar_connections c ON c.id=s.connection_id
               WHERE c.workspace_id=%s ORDER BY c.account_email,s.name""", (WORKSPACE_ID,)).fetchall()
    return {"calendars": [{"id": str(r[0]), "name": r[1], "color": r[2], "visible": r[3], "accountEmail": r[4]} for r in rows]}


class CalendarVisibility(BaseModel):
    id: str
    visible: bool


@app.patch("/api/calendars")
def update_calendar(body: CalendarVisibility, family_hub_session: Annotated[str | None, Cookie()] = None):
    current_session(family_hub_session)
    with connection() as conn:
        row = conn.execute(
            """UPDATE calendar_sources s SET visible=%s FROM calendar_connections c
               WHERE s.id=%s AND s.connection_id=c.id AND c.workspace_id=%s
               RETURNING s.id,s.visible""", (body.visible, body.id, WORKSPACE_ID)).fetchone()
    if not row:
        raise HTTPException(404, "Calendar not found")
    return {"calendar": {"id": str(row[0]), "visible": row[1]}}


@app.get("/api/markdown")
def get_markdown(family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    with connection() as conn:
        row = conn.execute("SELECT content,updated_at FROM markdown_documents WHERE workspace_id=%s", (WORKSPACE_ID,)).fetchone()
    return {"content": row[0] if row else "", "updatedAt": row[1] if row else None, "canEdit": session.role == "admin"}


class MarkdownBody(BaseModel):
    content: str


@app.put("/api/markdown")
def put_markdown(body: MarkdownBody, family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    if session.role != "admin":
        raise HTTPException(403, "Administrator access required")
    if len(body.content) > 200_000:
        raise HTTPException(413, "Markdown content must be 200,000 characters or fewer")
    with connection() as conn:
        row = conn.execute(
            """INSERT INTO markdown_documents(workspace_id,content,updated_by) VALUES(%s,%s,%s)
               ON CONFLICT(workspace_id) DO UPDATE SET content=EXCLUDED.content,
                 updated_by=EXCLUDED.updated_by,updated_at=now()
               RETURNING content,updated_at""", (WORKSPACE_ID, body.content, session.user_id)).fetchone()
    return {"content": row[0], "updatedAt": row[1], "canEdit": True}


@app.get("/api/task-notes")
def get_task_notes(family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    with connection() as conn:
        row = conn.execute("SELECT content,updated_at FROM task_notes_documents WHERE workspace_id=%s", (WORKSPACE_ID,)).fetchone()
    return {"content": row[0] if row else "", "updatedAt": row[1] if row else None, "canEdit": session.role == "admin"}


@app.put("/api/task-notes")
def put_task_notes(body: MarkdownBody, family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    if session.role != "admin":
        raise HTTPException(403, "Administrator access required")
    if len(body.content) > 200_000:
        raise HTTPException(413, "Markdown content must be 200,000 characters or fewer")
    with connection() as conn:
        row = conn.execute(
            """INSERT INTO task_notes_documents(workspace_id,content,updated_by) VALUES(%s,%s,%s)
               ON CONFLICT(workspace_id) DO UPDATE SET content=EXCLUDED.content,
                 updated_by=EXCLUDED.updated_by,updated_at=now()
               RETURNING content,updated_at""", (WORKSPACE_ID, body.content, session.user_id)).fetchone()
    return {"content": row[0], "updatedAt": row[1], "canEdit": True}


def _secret_santa_assignment(participant_ids: list[str], forbidden: dict[str, set[str]]) -> dict[str, str]:
    assignment: dict[str, str] = {}

    def assign(index: int, available: list[str]) -> bool:
        if index == len(participant_ids):
            return True
        giver = participant_ids[index]
        candidates = [
            recipient for recipient in available
            if recipient != giver and recipient not in forbidden.get(giver, set())
        ]
        random.shuffle(candidates)
        for recipient in candidates:
            assignment[giver] = recipient
            if assign(index + 1, [value for value in available if value != recipient]):
                return True
        assignment.pop(giver, None)
        return False

    if not assign(0, participant_ids.copy()):
        raise ValueError("No valid Secret Santa assignment is available for these participants.")
    return assignment


@app.get("/api/secret-santa")
def get_secret_santa(family_hub_session: Annotated[str | None, Cookie()] = None):
    current_session(family_hub_session)
    with connection() as conn:
        participants = conn.execute(
            """SELECT u.id,u.display_name
               FROM users u
               WHERE u.active=true AND u.group_member=true
               ORDER BY u.display_name"""
        ).fetchall()
        rounds = conn.execute(
            """SELECT r.id,r.created_at,COUNT(a.giver_id)
               FROM secret_santa_rounds r
               LEFT JOIN secret_santa_assignments a ON a.round_id=r.id
               WHERE r.workspace_id=%s AND r.status='sent'
               GROUP BY r.id
               ORDER BY r.created_at DESC
               LIMIT 10""",
            (WORKSPACE_ID,),
        ).fetchall()
    return {
        "participants": [{"id": str(row[0]), "name": row[1]} for row in participants],
        "rounds": [
            {"id": str(row[0]), "createdAt": row[1], "participantCount": row[2]}
            for row in rounds
        ],
    }


class SecretSantaDrawBody(BaseModel):
    participantIds: list[str] = Field(default_factory=list)
    message: str = Field(default="", max_length=5_000)


def _secret_santa_email_body(assignment: dict[str, str], user_message: str) -> str:
    body = f"You are Secret Santa for {assignment['recipient_name']}."
    if user_message:
        body += f"\n\n{user_message}"
    return body


def _send_secret_santa_emails(assignments: list[dict[str, str]], user_message: str) -> None:
    host = os.getenv("EMAIL_RELAY_HOST", "mail-relay").strip()
    port = int(os.getenv("EMAIL_RELAY_PORT", "2525"))
    sender = (os.getenv("EMAIL_RELAY_FROM") or os.getenv("RELAY_SMTP_USERNAME") or "").strip()
    if not sender:
        raise RuntimeError("EMAIL_RELAY_FROM or RELAY_SMTP_USERNAME must be configured.")
    with smtplib.SMTP(host, port, timeout=30) as client:
        for assignment in assignments:
            message = EmailMessage()
            message["Subject"] = "Family Hub Secret Santa"
            message["From"] = sender
            message["To"] = assignment["email"]
            message.set_content(_secret_santa_email_body(assignment, user_message))
            client.send_message(message, from_addr=sender, to_addrs=[assignment["email"]])


@app.post("/api/secret-santa", status_code=201)
def draw_secret_santa(body: SecretSantaDrawBody,
                      family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    if len(body.participantIds) < 2:
        raise HTTPException(400, "Select at least two participants.")
    try:
        participant_ids = list(dict.fromkeys(str(uuid.UUID(value)) for value in body.participantIds))
    except ValueError as error:
        raise HTTPException(400, "Participant IDs must be valid UUIDs.") from error
    if len(participant_ids) < 2:
        raise HTTPException(400, "Select at least two different participants.")

    placeholders = ",".join(["%s"] * len(participant_ids))
    with connection() as conn:
        rows = conn.execute(
            f"""SELECT u.id,u.display_name,u.email
                FROM users u
                WHERE u.id IN ({placeholders})
                  AND u.active=true AND u.group_member=true""",
            participant_ids,
        ).fetchall()
        if len(rows) != len(participant_ids):
            raise HTTPException(400, "All participants must be active members of the household access group.")
        people = {str(row[0]): {"name": row[1], "email": row[2]} for row in rows}
        ordered_ids = [participant_id for participant_id in participant_ids if participant_id in people]
        historical_rows = conn.execute(
            """SELECT a.giver_id,a.recipient_id
               FROM secret_santa_assignments a
               JOIN secret_santa_rounds r ON r.id=a.round_id
               WHERE r.workspace_id=%s AND r.status='sent'
                 AND r.id IN (
                   SELECT id FROM secret_santa_rounds
                   WHERE workspace_id=%s AND status='sent'
                   ORDER BY created_at DESC LIMIT 2
                 )""",
            (WORKSPACE_ID, WORKSPACE_ID),
        ).fetchall()
        forbidden: dict[str, set[str]] = {}
        for giver_id, recipient_id in historical_rows:
            giver, recipient = str(giver_id), str(recipient_id)
            if giver in people and recipient in people:
                forbidden.setdefault(giver, set()).add(recipient)
        try:
            assignment = _secret_santa_assignment(ordered_ids, forbidden)
        except ValueError as error:
            raise HTTPException(409, str(error)) from error
        round_id = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO secret_santa_rounds(id,workspace_id,created_by,status) VALUES(%s,%s,%s,'sending')",
            (round_id, WORKSPACE_ID, session.user_id),
        )
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO secret_santa_assignments(round_id,giver_id,recipient_id) VALUES(%s,%s,%s)",
                [(round_id, giver, recipient) for giver, recipient in assignment.items()],
            )

    emails = [
        {"giver_name": people[giver]["name"], "recipient_name": people[recipient]["name"],
         "email": people[giver]["email"]}
        for giver, recipient in assignment.items()
    ]
    try:
        _send_secret_santa_emails(emails, body.message.strip())
    except (OSError, smtplib.SMTPException, RuntimeError) as error:
        logger.exception("Secret Santa email delivery failed")
        with connection() as conn:
            conn.execute("UPDATE secret_santa_rounds SET status='failed',error=%s WHERE id=%s", (str(error), round_id))
        raise HTTPException(502, "The Secret Santa assignments were created, but email delivery failed.") from error
    with connection() as conn:
        conn.execute("UPDATE secret_santa_rounds SET status='sent' WHERE id=%s", (round_id,))
    return {"ok": True, "roundId": round_id, "participantCount": len(assignment)}


SCHEDULE_TYPES = {"once", "daily", "weekly", "weekly_assignment", "weekly_rotation", "non_school_weekly"}
TASK_STATUSES = {"pending", "completed", "skipped"}


def _add_days(value: date, amount: int) -> date:
    return value + timedelta(days=amount)


def _sunday_index(value: date) -> int:
    return (value.weekday() + 1) % 7


def _applies_on(schedule_type: str, due_date: date, created_at: date, weekdays: list[int], template_date: date | None) -> bool:
    if schedule_type == "once":
        return template_date == due_date
    if schedule_type in {"daily", "weekly_assignment"}:
        return True
    if schedule_type == "weekly_rotation":
        return not weekdays or _sunday_index(due_date) in weekdays
    if schedule_type == "non_school_weekly":
        return _sunday_index(due_date) in {0, 6}
    return _sunday_index(due_date) in weekdays


def _occurrence_index(schedule_type: str, due_date: date, created_at: date, weekdays: list[int],
                      rotate_on: int | None = None) -> int:
    if schedule_type == "once":
        return 0
    if schedule_type == "weekly_rotation":
        anchor = created_at
        if rotate_on is not None:
            anchor += timedelta(days=(rotate_on - _sunday_index(created_at)) % 7)
        return max(0, (due_date - anchor).days // 7)
    if schedule_type in {"weekly_assignment", "non_school_weekly"}:
        return max(0, (due_date - created_at).days // 7)
    index = 0
    current = created_at
    while current <= due_date:
        if schedule_type == "daily" or _sunday_index(current) in weekdays:
            if current == due_date:
                return index
            index += 1
        current += timedelta(days=1)
    return index


def _ensure_instances(cur, templates: list[dict], start: date, end: date) -> None:
    for template in templates:
        current = start
        created = template["created_at"].date()
        while current < end:
            if _applies_on(template["schedule_type"], current, created, template["weekdays"], template["due_date"]):
                assignees = template["assigned_person_ids"] or []
                index = _occurrence_index(
                    template["schedule_type"], current, created, template["weekdays"], template.get("rotate_on")
                )
                assigned = assignees[index % len(assignees)] if assignees else None
                cur.execute(
                    """INSERT INTO task_instances(id,template_id,due_date,assigned_person_id)
                       VALUES(%s,%s,%s,%s) ON CONFLICT(template_id,due_date) DO NOTHING""",
                    (str(uuid.uuid4()), template["id"], current, assigned),
                )
            current += timedelta(days=1)


def _available_people(conn):
    domain = os.getenv("ALLOWED_DOMAIN", "example.com").strip().lower()
    conn.execute(
        """INSERT INTO people(id,workspace_id,name)
           SELECT u.id,%s,u.display_name FROM users u
           WHERE lower(split_part(u.email,'@',2))=%s
           ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name""",
        (WORKSPACE_ID, domain),
    )
    return conn.execute(
        """SELECT p.id,p.name FROM people p
           WHERE p.workspace_id=%s AND
             EXISTS (
               SELECT 1 FROM users u
               WHERE u.id=p.id AND u.active=true AND u.group_member=true
                 AND lower(split_part(u.email,'@',2))=%s)
           ORDER BY p.name""",
        (WORKSPACE_ID, domain),
    ).fetchall()


def _ordered_person_ids(owner_id: str | None, rotation_ids: list[str]) -> list[str]:
    return list(dict.fromkeys(person_id for person_id in [owner_id, *rotation_ids] if person_id))


def _validate_due_by(value: str | None) -> None:
    if value is None:
        return
    if value in TASK_DUE_BY_PRESETS:
        return
    try:
        date.fromisoformat(value)
    except ValueError as error:
        raise HTTPException(400, "Invalid dueBy value") from error


@app.get("/api/tasks")
def get_tasks(request: Request, family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    preview_user_id = request.query_params.get("previewUserId")
    effective_user_id = session.user_id
    if preview_user_id:
        if session.role != "admin":
            raise HTTPException(403, "Administrator access required")
        with connection() as conn:
            if not conn.execute("SELECT 1 FROM people WHERE id=%s AND workspace_id=%s", (preview_user_id, WORKSPACE_ID)).fetchone():
                raise HTTPException(400, "Preview user not found")
        effective_user_id = preview_user_id
    start_text, end_text = request.query_params.get("from"), request.query_params.get("to")
    try:
        start, end = date.fromisoformat(start_text or ""), date.fromisoformat(end_text or "")
    except ValueError as error:
        raise HTTPException(400, "from and to must be YYYY-MM-DD with to after from") from error
    if start >= end:
        raise HTTPException(400, "from and to must be YYYY-MM-DD with to after from")
    with connection() as conn:
        templates = conn.execute(
            """SELECT id,title,description,schedule_type,due_date,weekdays,assigned_person_ids,
                      created_at,reward_cents,required_people,due_by,rotate_on
               FROM task_templates WHERE workspace_id=%s AND active=true""", (WORKSPACE_ID,)).fetchall()
        template_keys = ("id", "title", "description", "schedule_type", "due_date", "weekdays",
                         "assigned_person_ids", "created_at", "reward_cents", "required_people", "due_by", "rotate_on")
        template_rows = [dict(zip(template_keys, row)) for row in templates]
        _ensure_instances(conn.cursor(), template_rows, start, end)
        rows = conn.execute(
            """SELECT i.id,i.due_date,i.status,t.id,t.title,t.description,t.reward_cents,t.required_people,
                      t.due_by,t.schedule_type,t.weekdays,t.assigned_person_ids,t.rotate_on,
                      COALESCE(participants.assignees,'[]'::json),COALESCE(history.entries,'[]'::json)
               FROM task_instances i JOIN task_templates t ON t.id=i.template_id
               LEFT JOIN LATERAL (
                 SELECT json_agg(json_build_object('id',p.id,'name',p.name,'isSignup',p.is_signup)
                                 ORDER BY p.name) assignees
                 FROM (SELECT p.id,p.name,false is_signup FROM people p WHERE p.id=i.assigned_person_id
                       UNION SELECT p.id,p.name,true FROM people p JOIN task_instance_assignees a ON a.person_id=p.id
                       WHERE a.task_instance_id=i.id) p
               ) participants ON true
               LEFT JOIN LATERAL (
                 SELECT json_agg(json_build_object('id',h.id,'action',h.action,'actor',h.actor,
                   'previousStatus',h.previous_status,'newStatus',h.new_status,
                   'previousAssignedPersonId',h.previous_assigned_person_id,
                   'newAssignedPersonId',h.new_assigned_person_id,'personId',h.person_id,
                   'createdAt',h.created_at) ORDER BY h.created_at DESC) entries
                 FROM task_history h WHERE h.task_instance_id=i.id
               ) history ON true
               WHERE t.workspace_id=%s AND i.due_date >= %s AND i.due_date < %s
               ORDER BY i.due_date,i.status,t.title""", (WORKSPACE_ID, start, end)).fetchall()
        people = _available_people(conn)
    tasks = [{"id": str(r[0]), "dueDate": r[1], "status": r[2], "templateId": str(r[3]), "title": r[4],
          "description": r[5], "rewardCents": r[6], "requiredPeople": r[7], "dueBy": r[8],
          "scheduleType": r[9], "weekdays": r[10], "assignedPersonIds": [str(value) for value in (r[11] or [])],
          "rotateOn": r[12], "assignees": r[13], "history": r[14]} for r in rows]
    return {"tasks": tasks, "people": [{"id": str(r[0]), "name": r[1]} for r in people],
            "currentUserId": effective_user_id}


@app.get("/api/tasks/{task_id}")
def get_task(task_id: str, request: Request, family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    preview_user_id = request.query_params.get("previewUserId")
    effective_user_id = session.user_id
    if preview_user_id:
        if session.role != "admin":
            raise HTTPException(403, "Administrator access required")
        with connection() as conn:
            if not conn.execute("SELECT 1 FROM people WHERE id=%s AND workspace_id=%s", (preview_user_id, WORKSPACE_ID)).fetchone():
                raise HTTPException(400, "Preview user not found")
        effective_user_id = preview_user_id
    with connection() as conn:
        row = conn.execute(
            """SELECT i.id,i.due_date,i.status,t.id,t.title,t.description,t.reward_cents,t.required_people,
                      t.due_by,t.schedule_type,t.weekdays,t.assigned_person_ids,t.rotate_on,
                      COALESCE(participants.assignees,'[]'::json),COALESCE(history.entries,'[]'::json)
               FROM task_instances i JOIN task_templates t ON t.id=i.template_id
               LEFT JOIN LATERAL (
                 SELECT json_agg(json_build_object('id',p.id,'name',p.name,'isSignup',p.is_signup)
                                 ORDER BY p.name) assignees
                 FROM (SELECT p.id,p.name,false is_signup FROM people p WHERE p.id=i.assigned_person_id
                       UNION SELECT p.id,p.name,true FROM people p JOIN task_instance_assignees a ON a.person_id=p.id
                       WHERE a.task_instance_id=i.id) p
               ) participants ON true
               LEFT JOIN LATERAL (
                 SELECT json_agg(json_build_object('id',h.id,'action',h.action,'actor',h.actor,
                   'previousStatus',h.previous_status,'newStatus',h.new_status,
                   'previousAssignedPersonId',h.previous_assigned_person_id,
                   'newAssignedPersonId',h.new_assigned_person_id,'personId',h.person_id,
                   'createdAt',h.created_at) ORDER BY h.created_at DESC) entries
                 FROM task_history h WHERE h.task_instance_id=i.id
               ) history ON true
               WHERE t.workspace_id=%s AND i.id=%s""", (WORKSPACE_ID, task_id)
        ).fetchone()
        people = _available_people(conn)
    if not row:
        raise HTTPException(404, "Task not found")
    task = {"id": str(row[0]), "dueDate": row[1], "status": row[2], "templateId": str(row[3]), "title": row[4],
            "description": row[5], "rewardCents": row[6], "requiredPeople": row[7], "dueBy": row[8],
            "scheduleType": row[9], "weekdays": row[10], "assignedPersonIds": [str(value) for value in (row[11] or [])],
            "rotateOn": row[12], "assignees": row[13], "history": row[14]}
    return {"task": task, "people": [{"id": str(r[0]), "name": r[1]} for r in people],
            "currentUserId": effective_user_id}


class TaskBody(BaseModel):
    title: str
    description: str | None = None
    scheduleType: str
    dueDate: str | None = None
    weekdays: list[int] = Field(default_factory=list)
    ownerId: str | None = None
    rotationIds: list[str] = Field(default_factory=list)
    assignees: list[str] = Field(default_factory=list)
    rewardCents: int | None = None
    requiredPeople: int = 1
    dueBy: str | None = None
    rotateOn: int | None = None


@app.post("/api/tasks", status_code=201)
def create_task(body: TaskBody, family_hub_session: Annotated[str | None, Cookie()] = None):
    current_session(family_hub_session)
    if not body.title.strip() or body.scheduleType not in SCHEDULE_TYPES:
        raise HTTPException(400, "title and a valid scheduleType are required")
    due = None
    if body.scheduleType == "once":
        try:
            due = date.fromisoformat(body.dueDate or "")
        except ValueError as error:
            raise HTTPException(400, "A one-time task requires dueDate") from error
    recurrence_types = {"weekly", "weekly_rotation"}
    weekdays = sorted({day for day in body.weekdays if 0 <= day <= 6}) if body.scheduleType in recurrence_types else []
    if body.scheduleType in recurrence_types and not weekdays:
        raise HTTPException(400, "A recurring task requires at least one weekday")
    if body.requiredPeople < 1:
        raise HTTPException(400, "requiredPeople must be a positive integer")
    if body.rewardCents is not None and body.rewardCents < 0:
        raise HTTPException(400, "rewardCents must be a non-negative integer")
    _validate_due_by(body.dueBy)
    if body.rotateOn is not None and not 0 <= body.rotateOn <= 6:
        raise HTTPException(400, "rotateOn must be between 0 and 6")
    with connection() as conn:
        if body.ownerId is not None or body.rotationIds:
            person_ids = _ordered_person_ids(body.ownerId, body.rotationIds)
            if person_ids:
                available_ids = {
                    str(row[0]) for row in _available_people(conn)
                }
                if any(person_id not in available_ids for person_id in person_ids):
                    raise HTTPException(400, "Task owners must be active members of the household access group.")
        else:
            person_ids = []
            for name in body.assignees:
                name = name.strip()
                if not name:
                    continue
                row = conn.execute("SELECT id FROM people WHERE workspace_id=%s AND lower(name)=lower(%s) LIMIT 1",
                                   (WORKSPACE_ID, name)).fetchone()
                if row and row[0] not in person_ids:
                    person_ids.append(row[0])
        conn.execute(
            """INSERT INTO task_templates(id,workspace_id,title,description,schedule_type,due_date,weekdays,
               assigned_person_ids,reward_cents,required_people,due_by,rotate_on)
               VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (str(uuid.uuid4()), WORKSPACE_ID, body.title.strip(), body.description.strip() if body.description else None,
             body.scheduleType, due, weekdays, person_ids, body.rewardCents, body.requiredPeople,
             body.dueBy, body.rotateOn),
        )
    return {"ok": True}


class TaskUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    scheduleType: str | None = None
    dueDate: str | None = None
    weekdays: list[int] | None = None
    ownerId: str | None = None
    rotationIds: list[str] | None = None
    rewardCents: int | None = None
    requiredPeople: int | None = None
    dueBy: str | None = None
    rotateOn: int | None = None
    status: str | None = None
    assignedPersonId: str | None = None
    signupPersonId: str | None = None
    withdrawPersonId: str | None = None


class TaskRewardPayment(BaseModel):
    paid: bool


class UserRoleUpdate(BaseModel):
    role: str


@app.get("/api/admin/users")
def admin_users(family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    if session.role != "admin":
        raise HTTPException(403, "Administrator access required")
    with connection() as conn:
        rows = conn.execute(
            """SELECT id,email,display_name,role,active,group_member,last_login_at
               FROM users ORDER BY lower(display_name),lower(email)"""
        ).fetchall()
    return {"users": [{
        "id": str(row[0]), "email": row[1], "name": row[2], "role": row[3],
        "active": row[4], "groupMember": row[5], "lastLoginAt": row[6],
        "current": str(row[0]) == session.user_id,
    } for row in rows]}


@app.patch("/api/admin/users/{user_id}")
def update_admin_user(user_id: str, body: UserRoleUpdate,
                      family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    if session.role != "admin":
        raise HTTPException(403, "Administrator access required")
    if body.role not in {"admin", "user"}:
        raise HTTPException(400, "role must be admin or user")
    with connection() as conn:
        target = conn.execute("SELECT id,role FROM users WHERE id=%s", (user_id,)).fetchone()
        if not target:
            raise HTTPException(404, "User not found")
        if target[1] == "admin" and body.role == "user":
            admin_count = conn.execute("SELECT count(*) FROM users WHERE role='admin'").fetchone()[0]
            if admin_count <= 1:
                raise HTTPException(400, "At least one administrator is required")
        row = conn.execute(
            "UPDATE users SET role=%s WHERE id=%s RETURNING id,email,display_name,role,active,group_member,last_login_at",
            (body.role, user_id),
        ).fetchone()
    return {"user": {
        "id": str(row[0]), "email": row[1], "name": row[2], "role": row[3],
        "active": row[4], "groupMember": row[5], "lastLoginAt": row[6],
        "current": str(row[0]) == session.user_id,
    }}


@app.get("/api/admin/task-rewards")
def get_task_rewards(request: Request, family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    if session.role != "admin":
        raise HTTPException(403, "Administrator access required")
    try:
        start = date.fromisoformat(request.query_params.get("from") or "")
        end = date.fromisoformat(request.query_params.get("to") or "")
    except ValueError as error:
        raise HTTPException(400, "from and to must be YYYY-MM-DD") from error
    if start > end:
        raise HTTPException(400, "from must be on or before to")
    with connection() as conn:
        rows = conn.execute(
            """SELECT i.id,i.due_date,t.title,t.reward_cents,p.id,p.name,
                      i.completed_at,i.completed_by,i.paid_at,i.paid_by
               FROM task_instances i
               JOIN task_templates t ON t.id=i.template_id
               LEFT JOIN people p ON p.id=i.assigned_person_id
               WHERE t.workspace_id=%s AND i.status='completed'
                 AND t.reward_cents IS NOT NULL AND i.due_date BETWEEN %s AND %s
               ORDER BY i.paid_at NULLS FIRST,i.due_date,p.name,t.title""",
            (WORKSPACE_ID, start, end),
        ).fetchall()
    tasks = [{
        "id": str(row[0]), "dueDate": row[1], "title": row[2], "rewardCents": row[3],
        "personId": str(row[4]) if row[4] else None, "personName": row[5] or "Unassigned",
        "completedAt": row[6], "completedBy": row[7], "paidAt": row[8], "paidBy": row[9],
    } for row in rows]
    totals: dict[str, dict[str, object]] = {}
    for task in tasks:
        key = task["personId"] or "unassigned"
        total = totals.setdefault(key, {
            "personId": task["personId"], "personName": task["personName"],
            "totalCents": 0, "unpaidCents": 0,
        })
        total["totalCents"] = int(total["totalCents"]) + int(task["rewardCents"])
        if task["paidAt"] is None:
            total["unpaidCents"] = int(total["unpaidCents"]) + int(task["rewardCents"])
    return {"from": start, "to": end, "tasks": tasks, "totals": list(totals.values())}


@app.patch("/api/admin/task-rewards/{task_id}")
def update_task_reward_payment(task_id: str, body: TaskRewardPayment,
                               family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    if session.role != "admin":
        raise HTTPException(403, "Administrator access required")
    with connection() as conn:
        row = conn.execute(
            """UPDATE task_instances i
               SET paid_at=CASE WHEN %s THEN now() ELSE NULL END,
                   paid_by=CASE WHEN %s THEN %s ELSE NULL END,
                   updated_at=now()
               FROM task_templates t
               WHERE i.id=%s AND i.template_id=t.id AND t.workspace_id=%s
                 AND i.status='completed' AND t.reward_cents IS NOT NULL
               RETURNING i.id,i.paid_at,i.paid_by""",
            (body.paid, body.paid, session.email, task_id, WORKSPACE_ID),
        ).fetchone()
    if not row:
        raise HTTPException(404, "Reward task not found")
    return {"task": {"id": str(row[0]), "paidAt": row[1], "paidBy": row[2]}}


@app.patch("/api/tasks/{task_id}")
def update_task(task_id: str, body: TaskUpdate, family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    if body.status and body.status not in TASK_STATUSES:
        raise HTTPException(400, "Invalid task status")
    if body.signupPersonId and body.withdrawPersonId:
        raise HTTPException(400, "Choose sign-up or withdrawal, not both")
    editing = any(value is not None for value in (
        body.title, body.description, body.scheduleType, body.dueDate, body.weekdays,
        body.ownerId, body.rotationIds, body.rewardCents, body.requiredPeople, body.dueBy, body.rotateOn,
    ))
    with connection() as conn:
        if body.signupPersonId or body.withdrawPersonId:
            row = conn.execute(
                """SELECT t.required_people,i.assigned_person_id FROM task_instances i
                   JOIN task_templates t ON t.id=i.template_id
                   WHERE i.id=%s AND t.workspace_id=%s FOR UPDATE""", (task_id, WORKSPACE_ID)).fetchone()
            if not row:
                raise HTTPException(404, "Task not found")
            person_id = body.signupPersonId or body.withdrawPersonId
            if not conn.execute("SELECT 1 FROM people WHERE id=%s AND workspace_id=%s", (person_id, WORKSPACE_ID)).fetchone():
                raise HTTPException(404, "Person not found")
            if body.signupPersonId:
                count = conn.execute(
                    """SELECT COUNT(DISTINCT person_id) FROM (
                       SELECT assigned_person_id person_id FROM task_instances WHERE id=%s AND assigned_person_id IS NOT NULL
                       UNION SELECT person_id FROM task_instance_assignees WHERE task_instance_id=%s) p""",
                    (task_id, task_id)).fetchone()[0]
                if count >= row[0]:
                    raise HTTPException(409, "This job already has all required participants")
                inserted = conn.execute(
                    """INSERT INTO task_instance_assignees(task_instance_id,person_id) VALUES(%s,%s)
                       ON CONFLICT DO NOTHING RETURNING person_id""", (task_id, person_id)).fetchone()
                if inserted:
                    conn.execute("INSERT INTO task_history(id,task_instance_id,action,actor,person_id) VALUES(%s,%s,'signed_up',%s,%s)",
                                 (str(uuid.uuid4()), task_id, session.email, person_id))
            else:
                deleted = conn.execute("DELETE FROM task_instance_assignees WHERE task_instance_id=%s AND person_id=%s RETURNING person_id",
                                       (task_id, person_id)).fetchone()
                if deleted:
                    conn.execute("INSERT INTO task_history(id,task_instance_id,action,actor,person_id) VALUES(%s,%s,'withdrew',%s,%s)",
                                 (str(uuid.uuid4()), task_id, session.email, person_id))
            return {"ok": True}
        if editing:
            if session.role != "admin":
                raise HTTPException(403, "Administrator access required")
            if not body.title or not body.title.strip() or not body.scheduleType or body.scheduleType not in SCHEDULE_TYPES:
                raise HTTPException(400, "title and a valid scheduleType are required")
            if body.requiredPeople is not None and body.requiredPeople < 1:
                raise HTTPException(400, "requiredPeople must be a positive integer")
            if body.rewardCents is not None and body.rewardCents < 0:
                raise HTTPException(400, "rewardCents must be a non-negative integer")
            _validate_due_by(body.dueBy)
            if body.rotateOn is not None and not 0 <= body.rotateOn <= 6:
                raise HTTPException(400, "rotateOn must be between 0 and 6")
            if body.scheduleType == "once":
                try:
                    due = date.fromisoformat(body.dueDate or "")
                except ValueError as error:
                    raise HTTPException(400, "A one-time task requires dueDate") from error
            else:
                due = None
            weekdays = sorted({day for day in (body.weekdays or []) if 0 <= day <= 6})
            if body.scheduleType in {"weekly", "weekly_rotation"} and not weekdays:
                raise HTTPException(400, "A recurring task requires at least one weekday")
            person_ids = _ordered_person_ids(body.ownerId, body.rotationIds or [])
            if person_ids:
                available_ids = {str(row[0]) for row in _available_people(conn)}
                if any(person_id not in available_ids for person_id in person_ids):
                    raise HTTPException(400, "Task owners must be active members of the household access group.")
            template = conn.execute(
                """SELECT t.id FROM task_templates t JOIN task_instances i ON i.template_id=t.id
                   WHERE i.id=%s AND t.workspace_id=%s FOR UPDATE""", (task_id, WORKSPACE_ID)
            ).fetchone()
            if not template:
                raise HTTPException(404, "Task not found")
            template_id = template[0]
            conn.execute(
                """UPDATE task_templates SET title=%s,description=%s,schedule_type=%s,due_date=%s,
                   weekdays=%s,assigned_person_ids=%s,reward_cents=%s,required_people=%s,
                   due_by=%s,rotate_on=%s WHERE id=%s""",
                (body.title.strip(), body.description.strip() if body.description else None, body.scheduleType,
                 due, weekdays, person_ids, body.rewardCents, body.requiredPeople or 1,
                 body.dueBy, body.rotateOn, template_id),
            )
            conn.execute(
                """UPDATE task_instances SET assigned_person_id=%s
                   WHERE id=%s AND status='pending'""",
                (person_ids[0] if person_ids else None, task_id),
            )
            conn.execute(
                """DELETE FROM task_instances i
                   WHERE i.template_id=%s AND i.due_date >= CURRENT_DATE AND i.status='pending'
                     AND NOT EXISTS (SELECT 1 FROM task_instance_assignees a WHERE a.task_instance_id=i.id)
                     AND NOT EXISTS (SELECT 1 FROM task_history h WHERE h.task_instance_id=i.id)
                     AND i.id <> %s""",
                (template_id, task_id),
            )
            return {"ok": True}
        current = conn.execute(
            """SELECT i.status,i.assigned_person_id FROM task_instances i JOIN task_templates t ON t.id=i.template_id
               WHERE i.id=%s AND t.workspace_id=%s FOR UPDATE""", (task_id, WORKSPACE_ID)).fetchone()
        if not current:
            raise HTTPException(404, "Task not found")
        if body.status is not None and session.role != "admin" and current[1] != session.user_id:
            raise HTTPException(403, "You can only update the completion status of tasks assigned to you.")
        assigned_person_provided = "assignedPersonId" in body.model_fields_set
        next_status = body.status or current[0]
        next_person = body.assignedPersonId if assigned_person_provided else current[1]
        if next_person and not conn.execute("SELECT 1 FROM people WHERE id=%s AND workspace_id=%s", (next_person, WORKSPACE_ID)).fetchone():
            raise HTTPException(404, "Person not found")
        result = conn.execute(
            """UPDATE task_instances SET status=%s,assigned_person_id=%s,
               completed_at=CASE WHEN %s='completed' THEN now() WHEN %s='pending' THEN NULL ELSE completed_at END,
               completed_by=CASE WHEN %s='completed' THEN %s ELSE completed_by END,updated_at=now()
               WHERE id=%s RETURNING id,status,assigned_person_id""",
            (next_status, next_person, next_status, next_status, next_status, session.email, task_id)).fetchone()
        if current[0] != next_status:
            conn.execute("INSERT INTO task_history(id,task_instance_id,action,actor,previous_status,new_status) VALUES(%s,%s,'status_changed',%s,%s,%s)",
                         (str(uuid.uuid4()), task_id, session.email, current[0], next_status))
        if current[1] != next_person:
            conn.execute("INSERT INTO task_history(id,task_instance_id,action,actor,previous_assigned_person_id,new_assigned_person_id) VALUES(%s,%s,'reassigned',%s,%s,%s)",
                         (str(uuid.uuid4()), task_id, session.email, current[1], next_person))
    return {"task": {"id": str(result[0]), "status": result[1], "assignedPersonId": str(result[2]) if result[2] else None}}


@app.delete("/api/tasks/{task_id}")
def delete_task(task_id: str, family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    if session.role != "admin":
        raise HTTPException(403, "Administrator access required")
    with connection() as conn:
        row = conn.execute(
            """DELETE FROM task_templates t WHERE t.workspace_id=%s AND t.id=(
               SELECT i.template_id FROM task_instances i WHERE i.id=%s) RETURNING t.id""",
            (WORKSPACE_ID, task_id)).fetchone()
    if not row:
        raise HTTPException(404, "Task not found")
    return {"ok": True}


WEATHER = {0:"Clear sky",1:"Mainly clear",2:"Partly cloudy",3:"Overcast",45:"Foggy",48:"Rime fog",
           51:"Light drizzle",53:"Drizzle",55:"Heavy drizzle",61:"Light rain",63:"Rain",65:"Heavy rain",
           71:"Light snow",73:"Snow",75:"Heavy snow",80:"Light showers",81:"Showers",82:"Heavy showers",
           95:"Thunderstorm",96:"Thunderstorm with hail",99:"Thunderstorm with heavy hail"}


@app.get("/api/weather")
async def weather(latitude: float | None = None, longitude: float | None = None):
    if latitude is None or longitude is None or not -90 <= latitude <= 90 or not -180 <= longitude <= 180:
        raise HTTPException(400, "Valid latitude and longitude are required.")
    params = {"latitude": latitude, "longitude": longitude,
              "current": "temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m",
              "daily": "weather_code,temperature_2m_max,temperature_2m_min", "temperature_unit": "fahrenheit",
              "wind_speed_unit": "mph", "timezone": "auto", "forecast_days": 5}
    try:
        async with httpx.AsyncClient(headers={"User-Agent": "FamilyHub/1.0"}) as client:
            response = await client.get("https://api.open-meteo.com/v1/forecast", params=params)
            response.raise_for_status()
            data = response.json()
            location_response = await client.get(
                "https://nominatim.openstreetmap.org/reverse",
                params={
                    "lat": latitude,
                    "lon": longitude,
                    "format": "jsonv2",
                    "zoom": 10,
                    "addressdetails": 1,
                    "accept-language": "en",
                },
            )
            location_response.raise_for_status()
            address = location_response.json().get("address", {})
    except httpx.HTTPError as error:
        raise HTTPException(502, "Unable to load weather right now.") from error
    location = (
        address.get("city")
        or address.get("town")
        or address.get("village")
        or address.get("municipality")
        or address.get("county")
        or data["timezone"]
    )
    current = data["current"]
    return {"location": location, "timezone": data["timezone"], "current": {
        "temperature": current["temperature_2m"], "feelsLike": current["apparent_temperature"],
        "humidity": current["relative_humidity_2m"], "windSpeed": current["wind_speed_10m"],
        "description": WEATHER.get(current["weather_code"], "Unknown conditions")},
        "forecast": [{"date": day, "high": data["daily"]["temperature_2m_max"][i],
                      "low": data["daily"]["temperature_2m_min"][i],
                      "description": WEATHER.get(data["daily"]["weather_code"][i], "Unknown conditions")}
                     for i, day in enumerate(data["daily"]["time"])]}


@app.post("/api/google/sync")
def google_sync(family_hub_session: Annotated[str | None, Cookie()] = None):
    current_session(family_hub_session)
    result = sync_all_connections()
    return JSONResponse(result, status_code=207 if result["errors"] else 200)


@app.post("/api/google/users/sync")
def google_users_sync(family_hub_session: Annotated[str | None, Cookie()] = None):
    session = current_session(family_hub_session)
    if session.role != "admin":
        raise HTTPException(403, "Administrator access required")
    try:
        return sync_directory_users()
    except RuntimeError as error:
        raise HTTPException(503, str(error)) from error
    except Exception as error:
        raise HTTPException(502, "Unable to synchronize Google-domain users.") from error


@app.post("/api/google/maintenance")
def google_maintenance(x_cron_secret: Annotated[str | None, Header()] = None):
    if not os.getenv("CRON_SECRET") or x_cron_secret != os.getenv("CRON_SECRET"):
        raise HTTPException(401, "Unauthorized")
    result = sync_all_connections()
    return JSONResponse(result, status_code=207 if result["errors"] else 200)


@app.get("/api/google/connect")
def google_connect(family_hub_session: Annotated[str | None, Cookie()] = None):
    if not verify_session(family_hub_session):
        return RedirectResponse("/login")
    redirect_uri = os.getenv("GOOGLE_REDIRECT_URI", "")
    if not redirect_uri:
        raise HTTPException(503, "Google OAuth is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI.")
    flow = Flow.from_client_config(google_config(redirect_uri),
                                   scopes=["https://www.googleapis.com/auth/calendar.readonly", "openid", "email", "profile"])
    flow.redirect_uri = redirect_uri
    url, _ = flow.authorization_url(access_type="offline", prompt="consent")
    return RedirectResponse(url)


@app.get("/api/google/callback")
async def google_calendar_callback(code: str | None = None, family_hub_session: Annotated[str | None, Cookie()] = None):
    if not verify_session(family_hub_session):
        return RedirectResponse("/login")
    if not code:
        raise HTTPException(400, "Missing OAuth authorization code")
    redirect_uri = os.getenv("GOOGLE_REDIRECT_URI", "")
    flow = Flow.from_client_config(google_config(redirect_uri),
                                   scopes=["https://www.googleapis.com/auth/calendar.readonly", "openid", "email", "profile"])
    flow.redirect_uri = redirect_uri
    flow.fetch_token(code=code)
    token = flow.credentials
    async with httpx.AsyncClient() as client:
        profile = (await client.get("https://www.googleapis.com/oauth2/v2/userinfo",
                                    headers={"Authorization": f"Bearer {token.token}"})).json()
    with connection() as conn:
        conn.execute(
            """INSERT INTO calendar_connections(id,workspace_id,provider,account_email,access_token,refresh_token,expiry_date)
               VALUES(%s,%s,'google',%s,%s,%s,%s)
               ON CONFLICT(workspace_id,provider,account_email) DO UPDATE SET
                 access_token=EXCLUDED.access_token,refresh_token=EXCLUDED.refresh_token,expiry_date=EXCLUDED.expiry_date""",
            (str(uuid.uuid4()), WORKSPACE_ID, profile.get("email"), encrypt_secret(token.token),
             encrypt_secret(token.refresh_token or ""), int(token.expiry.timestamp() * 1000) if token.expiry else None),
        )
    return RedirectResponse("/dashboard")


@app.post("/api/google/notifications")
def google_notification(x_goog_channel_id: Annotated[str | None, Header()] = None,
                        x_goog_resource_id: Annotated[str | None, Header()] = None,
                        x_goog_channel_token: Annotated[str | None, Header()] = None):
    if not x_goog_channel_id or not x_goog_resource_id or not x_goog_channel_token:
        return Response(status_code=204)
    try:
        events = sync_source_by_channel(x_goog_channel_id, x_goog_resource_id, x_goog_channel_token)
        return {"ok": True, "events": events}
    except Exception:
        return Response(status_code=204)
