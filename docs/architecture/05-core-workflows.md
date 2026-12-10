# Core workflows

## 1. Sign in and establish a session

1. The user opens `/login` and selects the Google sign-in link.
2. `GET /api/auth/google` creates a Google OAuth authorization URL and stores a
   short-lived state cookie.
3. `/api/auth/google/callback` verifies the state and exchanges the code.
4. The API requires a verified email in `ALLOWED_DOMAIN`, then calls the Google
   Admin Directory API to verify membership in `GOOGLE_ACCESS_GROUP`.
5. The user is upserted into `users`; a matching `people` row is created.
   `ADMIN_EMAIL` controls the administrator role for the initial/admin identity.
6. A 14-day HMAC-signed `family_hub_session` cookie is returned and the browser
   is redirected to `/dashboard`.
7. Protected endpoints call `verify_session()` and reject invalid or expired
   cookies with HTTP 401.

Failure cases include invalid state/code (400), unavailable directory
configuration or lookup (503), and domain/group rejection (403). Logout
deletes the session cookie and redirects to `/login`.

## 2. Connect and synchronize Google Calendar

1. An authenticated user starts `/api/google/connect`.
2. Google grants read-only Calendar access through the configured
   `GOOGLE_REDIRECT_URI`.
3. The callback encrypts the access and refresh tokens and upserts a
   `calendar_connections` row.
4. `/api/google/sync`, the worker, or `/api/google/maintenance` calls
   `sync_all_connections()`.
5. Each connection’s calendar list is upserted into `calendar_sources`.
6. A source performs an initial time-window sync (one day back through 366 days
   forward) or an incremental sync using `sync_token`.
7. `_save_event()` upserts normalized events and deletes cancelled events.
8. A supported source receives a Google watch channel. Notifications validate
   all three channel headers and trigger a forced source sync.
9. `/api/events` filters visible, non-cancelled events by date range and
   workspace timezone.

If one connection fails, the aggregate sync returns the error list and the
manual endpoint uses HTTP 207. Source-level errors are stored in
`calendar_sources.sync_error`. Notification failures deliberately return 204,
which avoids retry storms but can hide operational failures from the caller.

## 3. Load the dashboard

1. `src/app/dashboard/page.tsx` requests `/api/auth/session`.
2. After authentication, `dashboard.tsx` loads events, calendar visibility,
   discovered apps, tasks, and weather in separate requests.
3. The API performs raw PostgreSQL reads and returns JSON-shaped data expected by
   the client components.
4. The selected date/range drives event and task queries. Calendar visibility
   changes use `PATCH /api/calendars`.
5. The browser stores only the selected display theme locally; changing themes
   updates CSS tokens immediately without a reload, while dashboard data is not
   cached by a server-side cache.

Weather is independent of authentication. The browser uses precise
geolocation when available and falls back to a local timezone-based
representative location when desktop location providers time out or report an
unavailable position. The API calls Open-Meteo and Nominatim synchronously and
returns HTTP 502 when either external request fails.

## 4. Create and materialize tasks

1. An authenticated user submits `POST /api/tasks`; the current endpoint does
   not require admin role for creation.
2. The API validates schedule type, one-time date, recurring weekdays, owners,
   reward amount, required people, due-by value, and rotation day.
3. A `task_templates` row stores the recurring rule and ordered owner IDs.
4. A task list request for `[from, to)` loads active templates and calls
   `_ensure_instances()` for every applicable date.
5. Each occurrence is inserted once using the
   `(template_id, due_date)` uniqueness constraint.
6. The response joins current assignment, signup participants, and history.

The recurrence implementation is in `api/main.py`:
`_applies_on()`, `_occurrence_index()`, and `_ensure_instances()`. A task
template update removes future pending instances that have no signup/history,
then allows later reads to recreate them from the new rule.

## 5. Update task state and history

- Assigned users can update completion status for their own task.
- Administrators can edit template fields, reassign, delete, and manage rewards.
- A user can assign the current occurrence to themselves when it is unassigned.
- Signup/withdrawal uses `task_instance_assignees` and records history.
- Status and reassignment changes update `task_instances` and add a
  `task_history` row.
- Deleting a task deletes the template and cascades its instances and history.

The API returns explicit 400/403/404/409 errors for invalid status, insufficient
participants, unauthorized edits, missing people, or missing tasks.

## 6. Generate the daily PDF report

1. The dashboard opens the Daily PDF dialog with tomorrow selected by default.
   The user can choose Today, Tomorrow, Upcoming 7 days, or a custom start
   date and 1–31 consecutive days.
2. The browser opens one `about:blank` tab synchronously from the click to
   avoid multi-popup blocking.
3. The dashboard requests
   `GET /api/reports/daily.pdf?date=YYYY-MM-DD&days=N` with the signed session
   cookie.
4. The API validates the date and range, materializes task instances for each
   local date, loads workspace TASK NOTES, and loads assigned/unassigned jobs
   plus visible calendar events.
5. ReportLab renders TASK NOTES as flowing Markdown content (including tables)
   immediately above the grouped job section.
6. Jobs are grouped by primary owner, with a separate `Unassigned` section.
   Events are ordered by all-day status and start time.
7. ReportLab renders each day as a US Letter page layout with a centered
   weekday/date header, workspace/timezone metadata, grouped jobs, vector
   checkboxes, and event rows without a location column.
8. For `N > 1`, `pypdf` merges the daily PDFs chronologically. The API returns
   one `Content-Disposition: inline` PDF with `Cache-Control: no-store`.
9. The browser navigates the already-open tab to a Blob URL and revokes that
   URL after five minutes. Popup-blocked or failed requests close the tab and
   show an explicit dashboard message.

The report is generated synchronously and is intentionally not affected by the
dashboard’s task visibility/status filters. Reports are not scheduled, stored,
or filtered by optional sections.

## 7. Run Secret Santa

1. The mini-app loads active, group-member users and recent sent rounds.
2. An authenticated user submits at least two participant IDs and an optional
   message.
3. The API revalidates that all selected users are active group members.
4. `_secret_santa_assignment()` searches for a random derangement and avoids
   assignments from the two most recent sent rounds where possible.
5. The round and assignments are inserted with status `sending`.
6. One email per giver is sent through the internal Postfix relay.
7. Success marks the round `sent`; SMTP/configuration failure marks it `failed`
   and returns HTTP 502.

A failed round retains assignments and has no built-in retry or cancellation
workflow. This is an important operational edge case.

## 8. Background maintenance

`api/worker.py` runs `run_once()` at startup and every five minutes thereafter.
It logs a result or exception to stdout. It does not process a general queue,
send reminders, or supervise itself. Container restart policy is the primary
recovery mechanism.
