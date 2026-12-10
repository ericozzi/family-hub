# Family Hub: Architecture and Development Plan

## 1. Product vision

Family Hub is a private, mobile-first web application for families,
households, and small teams. It brings calendars, recurring chores, reminders,
shared lists, photos, and lightweight household information into one
workspace.

The product should be inspired by the simplicity and glanceability of
Skylight Calendar, but should have an original design and should not depend on
a physical wall display. The primary clients are:

- Responsive web browsers
- An installable Progressive Web App (PWA)
- Optional native iOS and Android wrappers later

The initial deployment target is a locally hosted Docker stack managed through
Portainer and accessed privately through Cloudflare tunnels.

### Current implementation boundary

The repository currently implements a single fixed workspace with Google
authentication, read-only Google Calendar aggregation, recurring and rotating
tasks, task history and rewards, Markdown notes, weather, Docker-label app
discovery, Secret Santa, administrator controls, and synchronous Daily PDF
reports. Shared lists, surveys, reminders, widgets, photos, PWA packaging,
multi-workspace behavior, and two-way calendar editing remain future work.

## 2. Goals and non-goals

### Goals

- Aggregate several Google Calendars into one understandable family view.
- Support calendars for individuals, groups, and the whole household.
- Track one-time, recurring, and rotating chores.
- Let anyone with permission create reminders for themselves or others.
- Provide shared lists such as groceries, packing lists, and household supplies.
- Provide a survey mini-app so any permitted member can author surveys and send
  them to other people for responses.
- Send reminders through in-app notifications, push, email, and eventually SMS.
- Generate a daily PDF overview showing each person's schedule, assigned jobs,
  reminders, and other relevant household information.
- Provide a configurable dashboard made from independent widgets.
- Support seasonal themes and private family photo albums.
- Work for a family of five while remaining usable by larger families and
  small businesses.
- Be easy to back up, upgrade, and operate on a home server.

### Non-goals for the first release

- A physical wall-display appliance.
- Arbitrary third-party server-side plugins.
- Full two-way Google Calendar synchronization.
- Complex accounting, inventory, or enterprise project management.
- Native mobile applications before the PWA experience is proven.

## 3. Target architecture

The following remains the long-term target architecture; it is not the
topology currently deployed in this repository.

```text
Phone, tablet, desktop browser, installed PWA
                       |
              HTTPS reverse proxy
             Caddy or Traefik
                       |
             Next.js web application
           UI, API, authentication, widgets
                       |
       +---------------+----------------+
       |                                |
  PostgreSQL                         Redis
  durable data                 queue, cache, locks
       |                                |
       +---------------+----------------+
                       |
                 Background worker
       calendar sync, reminders, media jobs
                       |
    Google Calendar | SMS | Push | Object storage
```

### Suggested technology choices

| Area | Recommendation |
| --- | --- |
| Frontend | Next.js, React, TypeScript |
| Styling | Tailwind CSS or CSS modules |
| Calendar UI | FullCalendar standard edition |
| Database | PostgreSQL |
| ORM | Drizzle or Prisma |
| Background jobs | Redis plus BullMQ |
| Authentication | Auth.js or an OIDC provider |
| Reverse proxy | Caddy or Traefik |
| Photos | S3-compatible storage, optionally MinIO |
| SMS | Twilio behind a provider abstraction |
| Deployment | Docker Compose managed by Portainer |
| Private access | Cloudflare tunnels |
| Mobile | Responsive PWA first; Capacitor later if needed |

For the first version, the API can live in the Next.js application. A separate
API service should only be introduced when deployment scale or team boundaries
justify it.

### Current implementation note

The production implementation now uses Next.js/React/TypeScript for the
frontend and FastAPI/Python for the API and Google Calendar synchronization
worker. The frontend proxies `/api/*` requests to the internal FastAPI service;
this is an intentional departure from the original single-application
recommendation. The current stack does not include Redis, BullMQ, an ORM,
Caddy/Traefik, object storage, or a PWA service worker.

## 4. Current Docker Compose deployment

The deployed Compose stack currently contains:

- `app`: standalone Next.js web UI and `/api/*` rewrite
- `api`: FastAPI HTTP API and PostgreSQL/Google orchestration
- `google-sync-worker`: five-minute calendar maintenance loop
- `postgres`: application database
- `mail-relay`: Postfix SMTP relay used by Secret Santa
- Optional `cloudflared`: Cloudflare Tunnel profile

The API container has read-only access to the Docker socket for labeled app
discovery. PostgreSQL and the Postfix queue use persistent volumes. Health
checks exist for `app`, `api`, `postgres`, and `mail-relay`; the worker has no
dedicated health check. Cloudflare access is optional and is not the Compose
default.

Still planned operational work:

- A documented PostgreSQL backup and restore procedure.
- A migration version table and automated upgrade procedure.
- Structured application and worker logging with operational visibility.
- No public exposure of Portainer or PostgreSQL.
- Application authentication even when traffic is inside the private tunnel.
- Secret rotation and backup/restore runbooks.

Google OAuth callbacks require a stable HTTPS URL. Select and document the
callback hostname before registering the Google application.

## 5. Domain model

```text
Workspace
Person
Group
Membership

CalendarConnection
CalendarSource
CalendarEvent

TaskTemplate
TaskAssignmentRule
TaskInstance
TaskCompletion

Reminder
ReminderDelivery

SharedList
ListItem
ListTemplate
ListTemplateItem

Widget
DashboardLayout
Theme
PhotoAlbum
Photo
Survey
SurveyQuestion
SurveyRecipient
SurveyResponse
SurveyAnswer
AuditLog
```

All household data should be scoped by `workspace_id`. This makes the
application suitable for multiple families or small businesses without
reworking the data model.

## 6. Calendar aggregation

### Initial behavior

- Connect each Google account through OAuth.
- Let an administrator select which calendars to import.
- Assign a display owner or group to each source calendar.
- Store normalized local event records for fast rendering.
- Support day, week, month, and agenda views.
- Filter by person, group, calendar, and event type.
- Show source colors while also displaying text labels for accessibility.

### Synchronization design

Each imported event should retain:

- Provider name
- Source calendar ID
- Provider event ID
- ETag or version
- Recurrence information
- Time zone
- Last synchronization timestamp
- Deletion/cancellation state

Start read-only. Add two-way editing only after defining ownership, conflict
resolution, recurring-event exceptions, deletion behavior, and the authoritative
system for each event.

## 7. Tasks, chores, and rotation

Use a task template for the recurring rule and task instances for actual
occurrences.

Examples:

- Take out trash every Monday and Thursday.
- Alternate dishes between two children each week.
- Assign laundry to one person on a rotating schedule.
- Give all children the same task.

Task features:

- One-time and recurring schedules.
- Fixed-person, group, and rotating assignments.
- Skip, reassign, snooze, and complete actions.
- Completion history.
- Optional points, streaks, or rewards later.
- Reminders before or at the task due time.

Use standard recurrence rules where possible, while keeping assignment
rotation separate from date recurrence.

## 8. Shared lists

Shared lists are a first-class module, not a special type of task.

Example lists:

- Groceries
- Household supplies
- Packing
- School supplies
- Home improvement
- Gifts

### List capabilities

- Create, rename, archive, and delete lists.
- Add, edit, check off, restore, and remove items.
- Optional quantity, unit, category, notes, and preferred brand.
- Assign an item to a person.
- Sort manually, by category, or by store layout.
- Keep completed items available for restore and history.
- Duplicate a previous list.
- Define recurring list items such as milk or detergent.
- Create reusable list templates.
- Support secure read-only sharing later.

### Shared-list data

```text
SharedList
  id, workspace_id, name, description, color, archived_at

ListItem
  id, list_id, name, quantity, unit, category, notes
  assigned_to, position, completed_at, completed_by
  created_by, created_at, updated_at

ListTemplate
  id, workspace_id, name

ListTemplateItem
  id, template_id, name, quantity, category
```

The user interface should have both a compact dashboard widget and a
full-screen shopping mode. A grocery mode should move completed items to the
bottom instead of immediately hiding them.

## 9. Survey mini-app

Surveys are a lightweight, self-contained way for any permitted workspace
member to ask questions and collect responses from other people. The initial
version should support both household surveys and one-off surveys sent to
specific recipients.

### Survey capabilities

- Let any permitted member create, edit, publish, close, and archive a survey.
- Support a title, description, optional deadline, and a visible author.
- Support single-choice, multiple-choice, free-text, rating, and yes/no
  questions.
- Allow questions to be required and provide an explicit display order.
- Send a survey to selected workspace members or external recipients through a
  secure share link.
- Let authors resend invitations and see delivery and completion status.
- Allow one response per recipient by default, with an explicit option to
  allow updates before the survey closes.
- Show authors response summaries and individual answers according to the
  survey's privacy setting.
- Support anonymous responses when the author enables them; otherwise record
  the respondent identity.
- Respect workspace permissions, expiration, and closed-survey behavior.

Survey links must use high-entropy, revocable tokens and must not expose
workspace data beyond the survey and response scope. External recipients
should not need a workspace account, but the system should require a recipient
email or another configured verification method when the author chooses
identity-verified responses. Record invitation, delivery, response, and
revocation events in the audit history.

### Survey data

```text
Survey
  id, workspace_id, author_id, title, description, status
  anonymous, allow_response_updates, closes_at, published_at

SurveyQuestion
  id, survey_id, type, prompt, required, position, options

SurveyRecipient
  id, survey_id, person_id, email, token_hash
  invited_at, delivered_at, responded_at, revoked_at

SurveyResponse
  id, survey_id, recipient_id, respondent_id, submitted_at, updated_at

SurveyAnswer
  id, response_id, question_id, value
```

## 10. Reminders and messaging

Use a durable job queue rather than browser-only timers.

Reminder states:

```text
scheduled -> sent -> delivered -> acknowledged
                   |              |
                   +-> failed     +-> snoozed
```

Supported channels:

- In-app notifications
- Web push
- Email
- SMS

Each delivery should record provider message ID, attempt count, delivery
status, and error information. Reminder jobs must be idempotent so retries do
not send duplicates.

SMS should include:

- Explicit recipient consent.
- STOP/START/HELP handling.
- Quiet hours.
- Rate limits.
- Delivery status tracking.
- Provider-specific compliance configuration.

Inbound commands such as `add milk to groceries` should be added only after
identity verification and a clear command parser are in place.

## 11. Daily PDF overview

The application generates a printable PDF for a selected local date, or for a
consecutive range of 1–31 dates. The current report provides a household-wide
overview organized by primary owner, while also showing that day’s calendar
events.

The current report includes:

- Centered day-of-week/date header, workspace name, timezone, and generation
  timestamp.
- Assigned and unassigned jobs grouped by owner, with due values and vector
  checkboxes.
- Workspace TASK NOTES rendered as Markdown, including headings, emphasis,
  lists, line breaks, and tables, immediately above the job groups.
- Calendar event time, title, and calendar; event location is intentionally
  omitted.
- Chronological multi-day output combined into one PDF document.

Current PDF behavior:

- `GET /api/reports/daily.pdf?date=YYYY-MM-DD&days=N` is authenticated and
  generated synchronously by ReportLab.
- `days` is constrained to 1–31; multi-day output is merged with `pypdf` in
  chronological order while preserving per-day Letter pages.
- The dashboard opens one authenticated Blob URL in a browser tab with an
  inline response; it does not open one tab per day.
- Report data uses the workspace timezone and local date boundaries.

Not yet implemented:

- Scheduled report generation, section selection, report history, or a report
  snapshot table.
- Shared-list items, reminders, announcements, conflict summaries, or
  permission-specific private-event filtering in the report.
- A shared React print view or Playwright/Chromium PDF renderer; the current
  renderer is server-side ReportLab.

If report history is needed later, add:

```text
GeneratedReport
  id, workspace_id, report_date, generated_by
  parameters, snapshot_version, storage_key, created_at
```

## 12. Dynamic dashboard canvas

The dashboard is a responsive grid of registered widgets:

- Today
- Upcoming events
- Chores
- Shared lists
- Weather
- Meal plan
- Shopping list
- Announcements
- Countdowns
- Photo slideshow

Each widget should declare:

- Configuration schema
- Required permissions
- Data dependencies
- Supported sizes
- Refresh behavior
- Mobile rendering behavior

Widget configuration belongs to the workspace or individual user. Widget
implementations should use typed application APIs and should not execute
untrusted server-side code.

## 13. Themes and photos

Use design tokens for colors, spacing, typography, and card styles. Themes can
be activated manually or by date range:

- Spring
- Summer
- Back to school
- Halloween
- Thanksgiving
- Winter holidays
- Birthdays

Photo albums should be private by default. Store media outside the application
container, use access-controlled URLs, and include storage quotas and deletion
controls.

## 14. Open-source projects to evaluate

These projects are candidates for reuse, integration, or architectural
reference. Confirm current licenses and project activity before incorporating
code.

### Dashboard and widget systems

- [Homepage](https://github.com/gethomepage/homepage) - GPL-3.0. Highly
  customizable dashboard with many integrations and a calendar widget. Good
  reference for integrations, but its YAML-driven model is not ideal as the
  primary household application.
- [Homarr](https://github.com/homarr-labs/homarr) - Apache-2.0. Drag-and-drop
  dashboard, permissions, and calendar widgets. Evaluate for canvas ideas and
  possible integration.
- [MagicMirror2](https://github.com/MagicMirrorOrg/MagicMirror) - MIT.
  Modular display architecture worth studying, even though the project targets
  ambient displays.

### Calendar and task systems

- [Nextcloud Calendar](https://github.com/nextcloud/calendar) - AGPL-3.0.
  Mature CalDAV calendar implementation with shared calendars and reminders.
- [Nextcloud Tasks](https://github.com/nextcloud/tasks) - AGPL-3.0. Tasks,
  subtasks, due dates, and calendar integration.
- [Vikunja](https://github.com/go-vikunja/vikunja) - AGPL-3.0-or-later.
  Evaluate for recurring tasks, reminders, assignees, and CalDAV support.
- [FullCalendar](https://github.com/fullcalendar/fullcalendar) - Standard
  components are MIT-licensed. Evaluate as the calendar UI foundation.
  Confirm licensing for premium timeline/resource features before use.
- [Radicale](https://github.com/Kozea/Radicale) - Apache-2.0. Lightweight
  CalDAV server worth evaluating for self-hosted calendar interoperability.
- [vdirsyncer](https://github.com/pimutils/vdirsyncer) - BSD-3-Clause.
  Evaluate for server-to-server calendar synchronization, especially if a
  CalDAV bridge becomes necessary.

### Automation and notification systems

- [Home Assistant](https://github.com/home-assistant/core) - Apache-2.0.
  Evaluate for calendar-triggered automations, household integrations, and
  Twilio workflows.
- [Node-RED](https://github.com/node-red/node-red) - Apache-2.0. Useful for
  prototyping event-driven reminder flows.
- [Twilio Home Assistant integration](https://www.home-assistant.io/integrations/twilio/)
  - Evaluate as a reference for SMS delivery and event automation.

### Storage and infrastructure

- [MinIO](https://github.com/minio/minio) - Evaluate for S3-compatible
  self-hosted photo storage. Confirm current licensing and distribution terms
  for the intended deployment.
- [Keycloak](https://github.com/keycloak/keycloak) - Apache-2.0. Evaluate if
  the application eventually needs a dedicated identity provider and richer
  OIDC administration.
- [Caddy](https://github.com/caddyserver/caddy) - Apache-2.0. Evaluate for
  simple automatic HTTPS and reverse proxy configuration.

### Licensing guidance

Prefer consuming projects through stable APIs or deploying them as separate
services. Before copying code or tightly integrating AGPL/GPL projects, review
the license obligations with the intended distribution model. A custom
application using FullCalendar, PostgreSQL, Redis, and independently hosted
services provides the most flexibility.

## 15. Development roadmap

Status markers: `[x]` completed, `[~]` partially completed, `[ ]` not yet
implemented.

### Phase 0: Product definition

- [~] Define workspace, member, group, and permission behavior. Workspace,
  people, Google-authenticated users, and admin/user roles exist; groups and
  broader permission management remain.
- [~] Document Google Calendar ownership and editing rules. Current calendar
  access is read-only and visibility is administrator-controlled.
- Define notification consent, quiet hours, and SMS opt-out behavior.
- Create representative family scenarios.
- [x] Decide the canonical HTTPS OAuth callback hostname.

### Phase 1: Self-hosted foundation

- [~] Create the Docker Compose stack, including the web app, PostgreSQL, and
  background sync worker. An optional Cloudflare tunnel profile exists; it is
  not enabled by default.
- [x] Convert the production API, authentication, Google Calendar
  synchronization, and maintenance worker from Node.js to FastAPI/Python while
  preserving the existing API contracts.
- [x] Add Python unit, API, and worker tests plus Docker-based frontend build
  validation.
- [x] Add Portainer deployment documentation.
- [~] Add database migrations and backups. Numbered SQL files exist, but there
  is no migration runner/version table and backup/restore documentation
  remains.
- [~] Add authentication and workspace creation. Google authentication,
  domain restriction, user accounts, roles, and a default workspace exist;
  workspace creation UI remains.
- [~] Add health checks and structured logging. Health checks and sync-worker
  logging exist; broader structured application logging remains.
- [~] Establish Cloudflare tunnel/private-access deployment. An optional
  `cloudflared` Compose profile exists, but private access is not enabled by
  default.

### Phase 2: Calendar dashboard

- [x] Implement Google OAuth connections.
- [x] Import selected calendars read-only.
- [x] Build normalized event storage and incremental synchronization, including
  Google push notifications, watch-channel renewal, and a polling safety net.
- [~] Add date-based calendar and task views. The current dashboard is a
  selected-day view with a configurable date range in the API; dedicated
  weekly, monthly, and agenda UI views remain.
- [x] Move shared date navigation and view selection to the top of the grouped
  calendar/tasks section; keep calendar visibility and connection controls with
  the calendar display and administrative synchronization actions.
- [x] Add a browser-geolocation weather summary with city reverse geocoding and
  a detailed forecast popup.
- [~] Add person/group filtering and calendar colors. Calendar visibility and
  source colors exist; person/group filtering remains.

### Phase 3: Tasks and rotating chores

- [x] Add task templates and instances.
- [x] Implement recurrence and assignment rotation.
- [x] Add completion, skip, reassign, and history.
- [x] Add chore dashboard widget.
- [x] Add optional dollar rewards, participant limits, task deletion, and an
  assignee-grouped task grid.
- [x] Add task due-time presets and calendar-picked due dates.
- [x] Add current-user task completion controls, administrator completion of
  other users' tasks, and per-occurrence completion indicators.
- [x] Add task visibility and status filters, including administrator defaults
  and mobile-friendly filter controls.
- [x] Add administrator preview mode for selecting a household user without
  changing the active session.

### Phase 4: Shared lists

Not started; no shared-list tables or routes exist.

- Add list and item CRUD.
- Add real-time or near-real-time refresh.
- Add check-off, restore, categories, quantities, and notes.
- Add grocery/shopping mode.
- Add list templates and recurring items.

### Phase 5: Reminders

- Add in-app reminders and web push.
- Add durable scheduled jobs and retry handling.
- Add email notifications.
- Add Twilio SMS delivery and opt-out handling.
- Add reminder acknowledgment and snooze.
- Add survey authoring, recipient invitations, secure sharing, response
  collection, and response summaries.

### Phase 6: Canvas and personalization

- Add configurable widget layouts.
- Add mobile-specific widget rendering.
- Add themes and seasonal activation.
- Add photo albums and slideshow widgets.
- Add meal planning, announcements, and countdown widgets.
- [x] Add a shared Markdown notes mini-app with administrator-only inline
  editing, blur-save/Escape-cancel behavior, and read-only rendering for other
  users. Interactive tabbed groups are not part of the current scope.

### Phase 7: Reliability and expansion

- [x] Add Google push notifications and channel renewal.
- Evaluate two-way calendar editing.
- Add offline PWA edits and conflict handling.
- Add exports, restore testing, and audit history.
- Evaluate Capacitor packaging for native mobile distribution.
- Evaluate multi-workspace and guest sharing.

## 16. Recommended MVP

The first useful release should contain:

1. [x] Portainer-compatible Docker Compose deployment.
2. [~] Cloudflare tunnel/private HTTPS access.
3. [x] User accounts and one workspace.
4. [x] Read-only Google Calendar aggregation.
5. [x] Daily and weekly calendar views.
6. [~] People, groups, colors, and filters.
7. [x] Recurring and rotating chores.
8. [ ] Shared grocery and household lists.
9. [ ] In-app reminders.
10. [x] Daily PDF overview generation, browser preview, printing, and
    consecutive-day combined output. Scheduled reports remain future work.
11. [ ] Survey authoring and recipient response collection.
12. [ ] Installable mobile PWA.
13. [ ] PostgreSQL backup and restore documentation.

Defer SMS, two-way calendar editing, arbitrary plugins, and advanced photo
features until this workflow is reliable for the household.

## 17. Completed and unplanned implementation work

The following work was completed during implementation but was not part of the
original roadmap:

- [x] Add and deploy weather support with a header summary, city lookup, and
  detailed forecast popup.
- [x] Add the shared Markdown notes mini-app, persistent document storage, and
  administrator-only editing.
- [x] Add an app launcher popup for mini-apps and an administrator panel for
  user and calendar synchronization.
- [x] Group calendar controls, Household tasks, and calendar events into one
  outlined schedule section, with the Calendar heading and selector above the
  event display.
- [x] Show the Google Calendar connection action only when no calendars are
  connected.
- [x] Rename the product to Family Hub and remove the redundant dashboard
  Calendar title.
- [x] Add Material 3 styling, Google Material Symbols iconography, and a
  persistent runtime theme registry with clean, midnight, seasonal, holiday,
  and occasion themes.
- [x] Apply the selected theme's colors, background treatment, header styling,
  dividers, surfaces, and controls consistently across the dashboard; legacy
  `dark` local-storage values migrate to the Midnight theme.
- [x] Add responsive task-grid behavior with collapsible assignee groups,
  horizontal overflow handling, and grid-only task presentation.
- [x] Remove obsolete dashboard labels and standardize the remaining mini-app
  presentation.
- [x] Replace private-domain and family-specific references with generic
  household/application values in the active code, documentation, and
  deployment configuration. Historical Git commits were not rewritten.
- [x] Remove unused Node backend dependencies and the stale database seed
  command after the Python migration.
- [x] Rebuild and redeploy the Compose stack after the backend migration and
  dependency cleanup; verify service health through the frontend proxy.
- [x] Add authenticated Daily PDF reports with owner-grouped jobs, calendar
  events, local-timezone headers, inline browser preview, and combined
  1–31-day output.
- [x] Add administrator user/reward controls, preview mode, Docker-label app
  discovery, Secret Santa delivery, and responsive mobile navigation.
