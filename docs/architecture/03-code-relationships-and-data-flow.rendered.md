# Code relationships and data flow

## Browser request path

![Mermaid diagram 1](./mermaid-assets/03-code-relationships-and-data-flow-01.png)

The frontend does not call FastAPI directly; it relies on the internal
`beforeFiles` rewrite in [`next.config.mjs`](../../next.config.mjs).

## Authentication flow

![Mermaid diagram 2](./mermaid-assets/03-code-relationships-and-data-flow-02.png)

`api.auth.verify_session()` validates the signed cookie on protected routes.
Role checks are performed in `api.main.current_session()` callers. Calendar
notifications use a different trust boundary: the endpoint validates the
Google-provided channel ID, resource ID, and channel token by looking up the
matching database row.

## Calendar synchronization

![Mermaid diagram 3](./mermaid-assets/03-code-relationships-and-data-flow-03.png)

The worker calls `sync_all_connections()` immediately and every five minutes.
The user-facing `/api/google/sync` endpoint invokes the same function. The
`/api/google/maintenance` endpoint requires `X-Cron-Secret`. Unsupported push
notifications are downgraded by setting `watch_supported=false`; other sync
errors are recorded in `calendar_sources.sync_error`.

## Task data flow

![Mermaid diagram 4](./mermaid-assets/03-code-relationships-and-data-flow-04.png)

Task templates are stored once. A date-range read calls `_ensure_instances()`
to materialize applicable occurrences with `ON CONFLICT DO NOTHING`. Status,
assignment, signup, and withdrawal changes are written to the instance and,
for relevant mutations, to `task_history`.

## Secret Santa flow

![Mermaid diagram 5](./mermaid-assets/03-code-relationships-and-data-flow-05.png)

Assignments are persisted before email delivery. This makes failed delivery
observable, but a retry mechanism is not implemented.

## Daily report flow

The dashboard opens one browser tab from the user gesture and requests
`GET /api/reports/daily.pdf?date=YYYY-MM-DD&days=N` through the Next.js rewrite.
The authenticated FastAPI route materializes tasks and loads visible calendar
events for each local date, renders each US Letter day with ReportLab, and
merges multi-day output with `pypdf`. The browser navigates the tab to the
returned inline PDF Blob; no report queue or durable report history exists.

## External dependency relationships

| Caller | External dependency | Purpose |
| --- | --- | --- |
| `auth.py`/`main.py` | Google OAuth and userinfo | Sign-in |
| `google_sync.py` | Google Calendar API | Calendar list, events, watches |
| `google_directory.py` | Google Admin Directory API | User and group membership |
| `main.py.weather()` | Open-Meteo and Nominatim | Weather and location label |
| `main.py.get_apps()` | Docker socket | Dashboard app discovery |
| Secret Santa | `mail-relay:2525` | Internal SMTP delivery |

No event bus or queue connects these components; calls are synchronous except
for the worker loop and async HTTP/OAuth handlers.
