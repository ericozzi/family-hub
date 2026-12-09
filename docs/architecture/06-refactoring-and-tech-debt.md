# Refactoring and technical debt

Priorities below describe the current code, not the broader future product
vision. Effort is relative: **S** is a focused change, **M** spans a module or
schema boundary, and **L** requires a deployment/data migration.

## P0: protect production correctness

| Concern | Impact / effort | Evidence | Refactoring steps |
| --- | --- | --- | --- |
| Secrets and database defaults are unsafe for unattended deployment | High / S | `compose.yaml` uses `POSTGRES_PASSWORD: change-me`; `.env.example` contains replacement secrets; `api/secrets.py` derives token encryption from `SESSION_SECRET` | Require non-default database credentials at startup, validate required secrets centrally, document rotation/backup handling, and fail closed before serving traffic |
| Secret Santa sends synchronously after persisting assignments | High / M | `draw_secret_santa()` inserts a `sending` round, sends all mail inline, and only records failure after the SMTP call | Introduce an idempotent delivery record/state machine before adding a queue; make retries explicit and prevent duplicate messages |
| Google notification errors are swallowed | Medium/high / S | `google_notification()` returns 204 for all exceptions | Log channel/source/error identifiers, persist failure state, and expose an operational metric or admin status while retaining a non-retrying response if desired |
| No automated migration runner or upgrade path | High / L | `compose.yaml` relies on init scripts; README requires manual migration application | Add migration version tracking and a tested upgrade command; define backup/restore and rollback expectations before schema expansion |

## P1: reduce coupling and regression risk

| Concern | Impact / effort | Evidence | Refactoring steps |
| --- | --- | --- | --- |
| `api/main.py` mixes routing, SQL, authorization, and domain logic | High / M | The file contains all endpoints plus task recurrence and Secret Santa algorithms | Extract typed service modules for auth, tasks, calendars, and Secret Santa; keep route handlers thin and inject a database unit-of-work |
| Raw SQL and response shapes are duplicated | Medium/high / M | Event, task, user, and reward queries construct JSON manually in route handlers | Add query/repository functions and response models; centralize workspace scoping and serialization |
| Frontend and backend have no shared contract | Medium / M | Client components cast `response.json()` to local TypeScript types; Python models are independent | Publish OpenAPI-generated TypeScript types or a small shared schema; validate error envelopes consistently |
| Task creation permissions are inconsistent with task editing | Medium/high / S | `create_task()` calls `current_session()` but does not require admin; edits do | Decide the intended policy, enforce it consistently, and add endpoint tests for each role |
| Lazy task materialization occurs during read requests | Medium / M | `get_tasks()` and `get_task()` can create rows through `_ensure_instances()` | Move materialization to a bounded maintenance operation or use a clearly documented transactional command; add concurrency tests |

## P1: improve security and operational observability

| Concern | Impact / effort | Evidence | Refactoring steps |
| --- | --- | --- | --- |
| Docker socket is mounted into the API container | High / M | `compose.yaml` mounts `/var/run/docker.sock`; `/api/apps` lists labeled containers | Isolate discovery into a least-privileged sidecar or replace it with an explicit configured registry; document that socket access is host-root-equivalent |
| Calendar OAuth callback lacks an explicit state check | Medium/high / S | `google_calendar_callback()` accepts `code` but does not store/verify a state value | Add a short-lived, session-bound state cookie and reject mismatches before token exchange |
| OAuth/calendar token lifecycle is incomplete | Medium / M | `calendar_connections.expiry_date` is stored but `_calendar()` relies on Google client behavior and does not persist refreshed credentials | Explicitly refresh and persist tokens, handle revoked refresh tokens, and surface connection status |
| Logging and health checks are uneven | Medium / S | Worker prints only; no worker health check; notification errors are suppressed | Use structured logs with workspace/source identifiers, add worker liveness/readiness, and expose sync error state |

## P2: align implementation with the plan

The plan lists a much larger product surface than the repository currently
implements. The safest sequence is to stabilize the existing calendar/task
foundation before adding new modules:

1. Establish a real migration/versioning and backup process.
2. Extract bounded domain services and shared API contracts.
3. Add a durable job abstraction only for demonstrated asynchronous needs
   (calendar maintenance and email delivery), rather than introducing Redis
   solely because the plan mentions it.
4. Add planned modules one at a time with workspace authorization, schema,
   tests, and operational behavior defined together.

Current plan drift includes:

- **Deployment:** plan proposes Redis and Caddy/Traefik; Compose has neither.
- **API boundary:** plan originally recommends Next.js API; implementation uses
  FastAPI and a Next.js rewrite.
- **Domain model:** planned groups/memberships, reminders, lists, surveys,
  report history, widgets, photos, and audit logs are absent. On-demand Daily
  PDF generation exists, but it has no persisted report history or scheduler.
- **Client:** planned PWA/native progression is not represented by a manifest,
  service worker, or native wrapper.
- **Calendar scope:** current code is read-only and Google-specific, consistent
  with the plan’s first-release non-goal for two-way sync.

## Validation gap

Existing tests cover session signing, basic health/weather behavior, task owner
ordering, Daily PDF grouping/rendering/authorization and combined output,
Secret Santa assignment/body generation, and event save/delete helpers. They
do not cover the full HTTP authorization matrix, PostgreSQL queries, migration
upgrades, OAuth state handling, concurrent task materialization, mail retry
behavior, or Google watch validation. Each refactoring step should add focused
tests before changing behavior.
