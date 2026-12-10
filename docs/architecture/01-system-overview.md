# Family Hub system overview

Family Hub is a private, mobile-oriented household dashboard. The current
implementation provides Google-account sign-in, a PostgreSQL-backed dashboard,
read-only Google Calendar aggregation, recurring tasks, task rewards and
history, Markdown documents, weather, Docker-label app discovery, and a Secret
Santa mini-app.

## Architecture document index

| Document | Scope |
| --- | --- |
| [02. Code layers and modules](02-code-layers-and-modules.md) | Runtime layers, directories, and responsibilities |
| [03. Code relationships and data flow](03-code-relationships-and-data-flow.md) | Dependencies, request paths, synchronization, and diagrams |
| [04. Database and state](04-database-and-state.md) | PostgreSQL schema, migrations, secrets, and state lifecycle |
| [05. Core workflows](05-core-workflows.md) | Authentication, calendar, task, and Secret Santa workflows |
| [06. Refactoring and tech debt](06-refactoring-and-tech-debt.md) | Prioritized risks, plan drift, and remediation steps |

## Runtime topology

The deployed topology is defined in [`compose.yaml`](../../compose.yaml):

```text
Browser
  -> app:3000 (Next.js standalone server)
       /api/* rewrite -> api:8000 (FastAPI)
                              -> postgres:5432
                              -> Google APIs
                              -> Docker socket (app discovery)
                              -> mail-relay:2525 (Secret Santa mail)

google-sync-worker -> FastAPI synchronization code -> PostgreSQL/Google
cloudflared profile -> app:3000 (optional private/public tunnel)
```

The browser entry points are `/login`, `/dashboard`, dashboard sub-pages, and
the `/api/*` endpoints. [`src/app/layout.tsx`](../../src/app/layout.tsx)
provides the root metadata, stylesheet, and client-side theme bootstrap.
[`src/app/dashboard/themes.ts`](../../src/app/dashboard/themes.ts) defines the
theme token registry, while `dashboard.tsx` applies the selected theme at
runtime and persists it locally. [`src/app/dashboard/page.tsx`](../../src/app/dashboard/page.tsx)
checks the session before rendering the dashboard.

## Main deployed services

| Service | Current responsibility |
| --- | --- |
| `app` | Next.js production UI and `/api/*` proxy rewrite |
| `api` | FastAPI HTTP API, authentication callbacks, PostgreSQL access, Google operations |
| `google-sync-worker` | Five-minute maintenance loop calling `sync_all_connections()` |
| `postgres` | Durable application state and initialization SQL |
| `mail-relay` | Private Postfix relay to the configured authenticated SMTP server |
| `cloudflared` | Optional Cloudflare Tunnel profile |

Health checks exist for `app`, `api`, `postgres`, and `mail-relay`; the worker
has no health check of its own.

## Current feature boundary

Implemented code paths include:

- Google OAuth sign-in restricted by verified domain and Google group membership.
- Calendar OAuth connection, calendar visibility, initial/incremental event sync,
  Google watch notifications, and date-range event queries.
- Task templates and generated task instances with one-time, daily, weekly,
  assignment, rotation, and non-school scheduling modes.
- Task completion, skipping, reassignment, signup/withdrawal, history, rewards,
  and administrator reward payment tracking.
- Workspace Markdown and task-notes documents.
- Directory synchronization for users and group membership.
- Secret Santa assignment generation and email delivery.
- Authenticated ReportLab PDF reports containing owner-grouped jobs and each
  selected day’s calendar events. The endpoint accepts `days=1..31` and merges
  consecutive days into one inline PDF
  (`GET /api/reports/daily.pdf?date=YYYY-MM-DD&days=N`).
- Weather lookup through Open-Meteo and Nominatim.
- Dashboard discovery of running Docker containers using `family-hub.app.*`
  labels.

## Plan discrepancies

[`PLAN.md`](../../PLAN.md) describes a broader target product than the current
code. The plan calls for Redis/BullMQ, a reverse proxy, PWA support, shared
lists, surveys, reminders, widgets, themes, photos, and additional provider
abstractions. None of those modules or tables are present in the current
implementation. Daily PDF reports are implemented, but scheduled generation,
report history, and optional report sections are not. The plan’s
recommendation to keep the API inside Next.js is also superseded by the
implemented separate FastAPI service, as noted in `PLAN.md` itself.

The repository is currently single-workspace in behavior: [`api/db.py`](../../api/db.py)
defines one fixed `WORKSPACE_ID`, even though most core tables carry a
`workspace_id` for future scoping.
