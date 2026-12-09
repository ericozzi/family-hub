# Code layers and modules

## Layer map

| Layer | Locations | Responsibility |
| --- | --- | --- |
| Presentation | [`src/app`](../../src/app) | Next.js routes, client components, forms, dashboard rendering |
| API / application services | [`api/main.py`](../../api/main.py) | HTTP endpoints, authorization checks, validation, orchestration, SQL queries |
| Domain helpers | [`api/auth.py`](../../api/auth.py), task helpers in `api/main.py`, [`api/google_sync.py`](../../api/google_sync.py) | Signed sessions, recurrence/assignment rules, calendar synchronization |
| Persistence | [`api/db.py`](../../api/db.py), [`db/`](../../db) | PostgreSQL connections, schema, migration SQL, durable state |
| External integrations | [`api/google_directory.py`](../../api/google_directory.py), `api/google_sync.py`, weather code in `api/main.py` | Google OAuth/Calendar/Admin APIs, Open-Meteo, Nominatim, Docker API, SMTP |
| Deployment | [`compose.yaml`](../../compose.yaml), Dockerfiles, [`relay/`](../../relay) | Service composition, health checks, volumes, proxy/tunnel and SMTP relay |
| Tests | [`api/tests`](../../api/tests) | Focused unit/API tests for authentication, validation, assignment, and sync helpers |

## Presentation layer

- [`src/app/login/page.tsx`](../../src/app/login/page.tsx) starts Google sign-in.
- [`src/app/dashboard/page.tsx`](../../src/app/dashboard/page.tsx) gates the
  dashboard on `/api/auth/session`.
- [`src/app/dashboard/dashboard.tsx`](../../src/app/dashboard/dashboard.tsx)
  loads events, calendars, tasks, weather, and discovered apps, and issues task
  and calendar mutations.
- [`src/app/dashboard/tasks/task-details.tsx`](../../src/app/dashboard/tasks/task-details.tsx)
  handles task editing, assignment, status changes, and history display.
- `markdown-mini-app.tsx`, `secret-santa-mini-app.tsx`, `users/page.tsx`, and
  `rewards/page.tsx` are feature-specific client components.
- `dashboard.tsx` also owns the Daily PDF date/range dialog, authenticated
  browser-tab preview, task-owner grouping/collapse state, task filters, and
  responsive dashboard controls.

The UI is client-heavy and calls relative `/api/*` URLs. The Next.js rewrite in
[`next.config.mjs`](../../next.config.mjs) routes those requests to `api:8000`.
There is no shared generated API client or schema package between TypeScript
and Python.

## API layer

[`api/main.py`](../../api/main.py) is both the FastAPI route registry and most
of the application service layer. It contains:

- Session extraction and role checks through `current_session()`.
- Google sign-in and calendar OAuth callbacks.
- Event and calendar visibility queries.
- Markdown/task-notes persistence.
- Secret Santa assignment and mail orchestration.
- Task recurrence, instance materialization, assignment, history, and rewards.
- Administrator user and reward endpoints.
- Weather and Docker app discovery integrations.
- Daily PDF data collection and ReportLab rendering, including `pypdf`
  combination for consecutive-day reports.
- Google sync, maintenance, directory sync, and notification endpoints.

This centralization keeps the current application small, but it couples HTTP
transport, authorization, SQL, and domain logic in one large module.

## Domain and integration modules

- [`api/auth.py`](../../api/auth.py): HMAC-signed, base64url session cookie
  creation and verification. Sessions expire after 14 days.
- [`api/secrets.py`](../../api/secrets.py): AES-GCM encryption/decryption for
  Google tokens, deriving a 32-byte key from `SESSION_SECRET`.
- [`api/google_sync.py`](../../api/google_sync.py): Google Calendar client
  creation, event upserts/deletes, sync tokens, watch channels, and notification
  channel validation.
- [`api/google_directory.py`](../../api/google_directory.py): delegated Admin
  Directory access, access-group membership, and user synchronization.
- [`api/db.py`](../../api/db.py): a minimal connection context manager and the
  fixed workspace identifier.

## Data access

The API uses raw `psycopg` SQL. Transactions are committed when the connection
context exits successfully or explicitly through `conn.commit()` in sync
operations. There is no ORM, repository abstraction, query builder, Redis
cache, or background job queue.

## Deployment and operations

- [`Dockerfile`](../../Dockerfile) builds the standalone Next.js app.
- [`api/Dockerfile`](../../api/Dockerfile) builds the FastAPI and worker image.
- [`relay/Dockerfile`](../../relay/Dockerfile) and
  [`relay/entrypoint.sh`](../../relay/entrypoint.sh) configure Postfix.
- `compose.yaml` supplies service dependencies, health checks, and PostgreSQL
  and relay queue volumes.

## Boundaries that are not implemented

The plan’s proposed shared-list, survey, reminder, widget, theme, photo,
Redis, object-storage, and native/PWA layers have no corresponding source
directories or database tables. Daily PDF reporting is a current module, but
scheduled reports, report history, and the planned shared print-view layer are
not implemented.
