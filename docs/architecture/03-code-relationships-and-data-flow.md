# Code relationships and data flow

## Browser request path

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as Next.js app:3000
    participant A as FastAPI api:8000
    participant P as PostgreSQL

    B->>N: GET /dashboard
    N-->>B: Dashboard client bundle
    B->>N: GET /api/auth/session
    N->>A: Rewrite /api/auth/session
    A-->>N: Authenticated role
    N-->>B: Session JSON
    B->>N: GET /api/events, /api/tasks, /api/weather
    N->>A: Rewritten API requests
    A->>P: SQL queries
    P-->>A: Rows
    A-->>N: JSON response
    N-->>B: JSON response
```

The frontend does not call FastAPI directly; it relies on the internal
`beforeFiles` rewrite in [`next.config.mjs`](../../next.config.mjs).

## Authentication flow

```mermaid
sequenceDiagram
    participant U as User
    participant A as FastAPI
    participant G as Google OAuth
    participant D as Google Directory
    participant P as PostgreSQL

    U->>A: GET /api/auth/google
    A-->>U: Google authorization redirect + state cookie
    U->>G: Authenticate and authorize
    G-->>A: /api/auth/google/callback?code&state
    A->>G: Exchange code and fetch profile
    A->>D: Verify domain group membership
    D-->>A: Allowed / denied
    A->>P: Upsert users and people
    A-->>U: Session cookie + redirect /dashboard
```

`api.auth.verify_session()` validates the signed cookie on protected routes.
Role checks are performed in `api.main.current_session()` callers. Calendar
notifications use a different trust boundary: the endpoint validates the
Google-provided channel ID, resource ID, and channel token by looking up the
matching database row.

## Calendar synchronization

```mermaid
flowchart TD
    C[Google Calendar OAuth] --> CC[calendar_connections]
    CC --> S[calendar_sources]
    S --> F{First/full sync?}
    F -->|yes| L[Google events.list with time window]
    F -->|incremental| I[Google events.list with syncToken]
    L --> E[_save_event]
    I --> E
    E --> CE[calendar_events upsert]
    E -->|cancelled| X[Delete matching event]
    CE --> T[Save sync token and last_synced_at]
    T --> W[Renew Google watch channel]
    W --> N[Google notification]
    N --> V[Validate channel headers]
    V --> I
```

The worker calls `sync_all_connections()` immediately and every five minutes.
The user-facing `/api/google/sync` endpoint invokes the same function. The
`/api/google/maintenance` endpoint requires `X-Cron-Secret`. Unsupported push
notifications are downgraded by setting `watch_supported=false`; other sync
errors are recorded in `calendar_sources.sync_error`.

## Task data flow

```mermaid
flowchart LR
    UI[Dashboard/task details] --> API[Task endpoints in api/main.py]
    API --> TT[task_templates]
    API --> TI[task_instances]
    API --> TA[task_instance_assignees]
    API --> TH[task_history]
    TT -->|date-range request| M[_ensure_instances]
    M --> TI
    TI --> UI
    TI --> RP[Reward report/payment]
```

Task templates are stored once. A date-range read calls `_ensure_instances()`
to materialize applicable occurrences with `ON CONFLICT DO NOTHING`. Status,
assignment, signup, and withdrawal changes are written to the instance and,
for relevant mutations, to `task_history`.

## Secret Santa flow

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as FastAPI
    participant P as PostgreSQL
    participant R as Postfix relay
    participant G as Google SMTP

    B->>A: POST /api/secret-santa
    A->>P: Validate active group members
    A->>A: Generate derangement avoiding two recent rounds
    A->>P: Insert sending round and assignments
    A->>R: SMTP messages
    R->>G: Authenticated STARTTLS relay
    alt delivery succeeds
        A->>P: Mark round sent
        A-->>B: 201 participant count
    else delivery fails
        A->>P: Mark round failed + error
        A-->>B: 502
    end
```

Assignments are persisted before email delivery. This makes failed delivery
observable, but a retry mechanism is not implemented.

## Daily report flow

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as Next.js app:3000
    participant A as FastAPI api:8000
    participant P as PostgreSQL
    participant R as ReportLab/pypdf

    B->>B: Open one about:blank tab from the user gesture
    B->>N: GET /api/reports/daily.pdf?date=YYYY-MM-DD&days=N
    N->>A: Rewrite authenticated request
    A->>P: Materialize tasks and load events for each local date
    P-->>A: Daily task/event data
    A->>R: Render each Letter report
    alt N = 1
        R-->>A: One PDF
    else N > 1
        R-->>A: Merge daily PDFs chronologically
    end
    A-->>B: Inline PDF bytes
    B->>B: Navigate the tab to an authenticated Blob URL
```

The route requires the existing signed session cookie, materializes task
instances for each requested date, queries visible calendar events, groups
tasks by primary owner with an `Unassigned` group, and emits one inline PDF.
The dashboard supports 1–31 consecutive days and opens one browser tab rather
than attempting one popup per day. There is no queue or report history store.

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
