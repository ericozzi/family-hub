# Database and state

## PostgreSQL

The database is PostgreSQL 17 (`postgres:17-alpine`) with a persistent
`postgres-data` volume. Initialization mounts [`db/schema.sql`](../../db/schema.sql)
and selected numbered SQL files from `009` through `016` in
[`compose.yaml`](../../compose.yaml). The schema file already contains the
current consolidated shape for most tables; the numbered files document
incremental evolution and are also mounted for fresh database initialization.

The application currently uses the fixed workspace UUID in
[`api/db.py`](../../api/db.py), seeded as `Family Hub` in `schema.sql`.

## Entity groups

### Workspace and identity

- `workspaces`: workspace name, timezone, and creation time.
- `people`: workspace-scoped display identities and colors.
- `users`: Google subject, email, display name, role, active state, group
  membership, and login timestamp.

`users.id` is also inserted into `people.id` for directory-authenticated users.
The schema does not define a foreign key from `people` to `users`, so this is an
application convention rather than an enforced relationship.

### Calendars

- `calendar_connections`: encrypted Google access and refresh tokens per
  workspace/provider/account.
- `calendar_sources`: provider calendar metadata, visibility, sync token,
  watch-channel fields, last sync time, and sync error.
- `calendar_events`: normalized event title, description, location, timestamps,
  all-day flag, status, and provider event identity.

Uniqueness is enforced for `(workspace_id, provider, account_email)`,
`(connection_id, provider_calendar_id)`, and `(source_id, provider_event_id)`.
There are no additional explicit indexes in the repository; PostgreSQL primary
keys and unique constraints provide the visible indexes.

### Tasks

- `task_templates`: recurrence mode, date/weekdays, ordered owner UUID array,
  reward amount, required participant count, due-by value, rotation day, and
  active flag.
- `task_instances`: one occurrence per template/date, status, current owner,
  completion and reward-payment metadata.
- `task_instance_assignees`: extra signup participants.
- `task_history`: status, reassignment, signup, and withdrawal audit entries.

Foreign keys cascade from templates to instances and from instances to signup
and history rows. Owner references use `ON DELETE SET NULL`.

### Documents and Secret Santa

- `markdown_documents`: one workspace document with editor and timestamp.
- `task_notes_documents`: one workspace task-notes document with editor and
  timestamp.
- `secret_santa_rounds`: sending/sent/failed round status and error.
- `secret_santa_assignments`: one giver and one recipient per round, with
  uniqueness and a no-self-assignment check.

## State and caching

There is no Redis, application cache, queue, or object store. The browser
stores the selected visual theme in `localStorage`; the theme registry and CSS
tokens are defined in `src/app/dashboard/themes.ts` and applied without a
reload. Task instances are materialized lazily during reads, and Google sync state is held in
`calendar_sources.sync_token` and watch fields.

Daily PDF generation is stateless: report bytes are built synchronously from
the selected local dates and returned in the response. The browser temporarily
holds the authenticated Blob URL for preview; no generated-report table,
history, or durable PDF storage exists.

The Postfix relay has a persistent `mail-relay-queue` volume. Google OAuth
tokens are encrypted at rest using AES-GCM in [`api/secrets.py`](../../api/secrets.py);
the encryption key is derived from `SESSION_SECRET`, so rotating that secret
invalidates the ability to decrypt existing tokens.

## Migration lineage and operational caveats

The numbered files include repeated `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE`,
and constraint replacement operations. Relevant milestones include:

| Migration | Change |
| --- | --- |
| `002`-`004` | Initial task templates/instances, modes, rewards, signups |
| `005` | Google-linked users |
| `006`-`007` | Calendar sync tokens and watch support |
| `008` | Task history |
| `009` | Workspace Markdown document |
| `010`-`012` | Directory activity and group membership |
| `013` | Secret Santa |
| `014`-`016` | Scheduling options, reward payments, task notes |

There is no migration-version table or migration runner. Docker’s
`/docker-entrypoint-initdb.d` scripts run only when the PostgreSQL data volume
is first initialized; applying later schema changes to an existing volume is a
manual operational step. The README explicitly tells operators to apply some
calendar migrations to an existing database, but there is no automated upgrade
procedure.

## Missing planned state

The plan’s `Group`, `Membership`, reminders/deliveries, shared lists, surveys,
dashboard layouts/widgets, themes, photos, audit log, and generated-report
history have no current tables. Daily PDFs are generated on demand but are not
stored. These future state models should not be assumed available to callers.
