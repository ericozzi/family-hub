# Family Hub

Family Hub is a mobile-first, self-hosted shared calendar foundation.
This implementation covers the first two plan phases:

- Phase 1: Docker/Portainer foundation, PostgreSQL schema, health checks,
  authentication, and Tailscale-ready private deployment.
- Phase 2: Read-only Google Calendar connections, local event synchronization,
  daily calendar views, date selection, and calendar filtering groundwork.

## Run with Docker Compose

```bash
cp .env.example .env
# Edit .env and replace SESSION_SECRET. Set ADMIN_EMAIL to the administrator
# account that should receive the administrator role. Set ALLOWED_DOMAIN to
# the Google email domain permitted to sign in.
docker compose up -d --build
```

Open `http://localhost:3000`. For private access, publish the service through
your Tailscale network or place it behind a Tailscale HTTPS hostname.

For local HTTP access, keep `COOKIE_SECURE=false`. Set `COOKIE_SECURE=true`
when the application is accessed through HTTPS.

### Cloudflare Tunnel

Create a named tunnel in Cloudflare, configure its public hostname (for
example, `calendar.example.com`) to route to:

```text
http://app:3000
```

Copy the tunnel token into `CLOUDFLARE_TUNNEL_TOKEN` in `.env`, then start the
optional tunnel profile:

```bash
docker compose --profile cloudflare up -d
```

The `cloudflared` container shares the Compose network with the application, so
the Cloudflare origin can use the `app` service name. Set `APP_URL`,
`COOKIE_SECURE=true`, `GOOGLE_AUTH_REDIRECT_URI`, and `GOOGLE_REDIRECT_URI`
to the HTTPS hostname before using Google OAuth. Keep the token secret.

The default database schema creates a workspace named `Family Hub`, an
`Everyone` person, and the user account tables. Users sign in with Google;
only verified accounts from `ALLOWED_DOMAIN` are allowed. `ADMIN_EMAIL`
identifies the administrator; other allowed accounts are normal users.

## Google Calendar setup

Create a Google OAuth web application and set the authorized redirect URI to
the exact value of `GOOGLE_REDIRECT_URI`, for example:

```text
http://localhost:3000/api/google/callback
```

Set these values in `.env`:

```text
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_AUTH_REDIRECT_URI=https://your-private-hostname/api/auth/google/callback
GOOGLE_REDIRECT_URI=https://your-private-hostname/api/google/callback
GOOGLE_WEBHOOK_URL=https://your-private-hostname/api/google/notifications
```

To populate task-owner choices from the Google Workspace directory, configure a
service account with domain-wide delegation for the Google Admin Directory
Users read-only scope. Set its JSON credentials and an administrator account
for delegation:

```text
GOOGLE_DIRECTORY_SERVICE_ACCOUNT_JSON={"type":"service_account",...}
GOOGLE_DIRECTORY_ADMIN_EMAIL=admin@your-domain.example
GOOGLE_ACCESS_GROUP=household@your-domain.example
```

An administrator can then choose **Sync Google users** in the task card.
Only active members of `GOOGLE_ACCESS_GROUP` can sign in or be assigned new
tasks. Suspended, removed, or non-member directory users remain in the
database for history but are excluded from access and new task assignments.
The delegated service account must also be authorized for
`https://www.googleapis.com/auth/admin.directory.group.member.readonly`.

Register both redirect URIs in the Google Cloud OAuth client. For an existing database, apply `db/005-google-users.sql`,
`db/006-calendar-sync.sql`, and `db/007-calendar-watch-support.sql`.

Sign in, choose **Connect Google Calendar**, authorize read-only calendar
access, then choose **Sync now**. Events are imported into PostgreSQL and
displayed in the selected day's schedule.

Calendar synchronization runs automatically through Google Calendar watch
notifications and the `google-sync-worker` Compose service. The worker
renews watch channels, performs incremental syncs, and retries synchronization
every five minutes as a safety net. `GOOGLE_WEBHOOK_URL` must be a publicly
reachable HTTPS URL; it defaults to
`APP_URL/api/google/notifications`.

## Email relay

The private Postfix-based `mail-relay` Compose service accepts SMTP connections
from other Compose services at `mail-relay:2525` and forwards messages to
Google over authenticated STARTTLS. It keeps a persistent delivery queue,
does not publish an SMTP port to the host or internet, and can deliver to both
Google Workspace and external recipients.

Configure a Google Workspace mailbox and an app password in `.env`:

```text
RELAY_SMTP_HOST=smtp.gmail.com
RELAY_SMTP_PORT=587
RELAY_SMTP_USERNAME=notifications@your-domain.example
RELAY_SMTP_PASSWORD=your-16-character-app-password
```

The mailbox must have two-step verification enabled before an app password can
be created. Internal services should connect to `EMAIL_RELAY_HOST` and
`EMAIL_RELAY_PORT`; the relay handles Google authentication and STARTTLS.

## Secret Santa

The dashboard includes a Secret Santa mini-app. Select the active household
members who should participate and choose the mail icon to draw assignments.
Each participant receives only their own assignment through the internal
Postfix relay. The app prevents self-assignments and avoids assignments from
the two most recent completed draws when a valid arrangement exists.

Enter an optional message in the app; it is included in every assignment
email. The Secret Santa database migration is `db/013-secret-santa.sql`.

## Portainer

Create a new Portainer Stack from this directory, provide the `.env` values in
the stack environment configuration, and deploy `compose.yaml`. Keep the
PostgreSQL volume backed up. Do not expose Portainer, PostgreSQL, or Redis
directly to the public internet.

### App launcher discovery

The API reads running Docker containers with these labels and adds them to the
dashboard app launcher:

```yaml
labels:
  family-hub.app: "true"
  family-hub.app.name: "Example"
  family-hub.app.url: "https://example.example.com"
  family-hub.app.icon: "widgets"
  family-hub.app.order: "100"
```

`family-hub.app.url` may also be a path such as `/dashboard/example`. The API
service mounts the Docker socket to perform discovery; treat that socket as
privileged access and only deploy this configuration on a trusted host.

## Development

The application uses Next.js and TypeScript for the frontend, FastAPI and
Python for backend APIs and synchronization, PostgreSQL for persistence, and
Google's Python API clients for calendar integration. Node.js and Python are
not required on the host when using Docker:

```bash
docker compose build
docker compose run --rm api pytest -q api/tests
```
