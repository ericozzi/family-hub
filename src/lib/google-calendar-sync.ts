import { google, calendar_v3 } from "googleapis";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { WORKSPACE_ID } from "@/lib/constants";
import { decryptSecret } from "@/lib/secrets";

type Connection = {
  id: string;
  access_token: string;
  refresh_token: string;
  expiry_date: number | null;
};

type Source = {
  id: string;
  connection_id: string;
  provider_calendar_id: string;
  sync_token: string | null;
  watch_channel_id: string | null;
  watch_resource_id: string | null;
  watch_channel_token: string | null;
  watch_expiration: string | null;
  watch_supported: boolean;
  last_synced_at: string | null;
};

export type SyncResult = {
  events: number;
  sources: number;
  errors: string[];
};

function calendarClient(connection: Connection) {
  const auth = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
  auth.setCredentials({
    access_token: decryptSecret(connection.access_token),
    refresh_token: decryptSecret(connection.refresh_token),
    expiry_date: connection.expiry_date
  });
  return google.calendar({ version: "v3", auth });
}

function isGone(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 410;
}

function webhookAddress(): string {
  const value = process.env.GOOGLE_WEBHOOK_URL ?? `${process.env.APP_URL ?? ""}/api/google/notifications`;
  if (!value.startsWith("https://")) {
    throw new Error("GOOGLE_WEBHOOK_URL or APP_URL must be an HTTPS URL for Google Calendar notifications");
  }
  return value;
}

async function saveEvent(sourceId: string, event: calendar_v3.Schema$Event): Promise<number> {
  if (!event.id) return 0;
  if (event.status === "cancelled") {
    await db.query(
      "DELETE FROM calendar_events WHERE source_id = $1 AND provider_event_id = $2",
      [sourceId, event.id]
    );
    return 1;
  }
  if (!event.start || !event.end || !event.summary) return 0;
  const allDay = Boolean(event.start.date);
  const startsAt = event.start.dateTime ?? `${event.start.date}T00:00:00Z`;
  const endsAt = event.end.dateTime ?? `${event.end.date}T00:00:00Z`;
  await db.query(
    `INSERT INTO calendar_events
       (id, source_id, provider_event_id, title, description, location, starts_at, ends_at, all_day, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (source_id, provider_event_id)
     DO UPDATE SET title=EXCLUDED.title, description=EXCLUDED.description,
       location=EXCLUDED.location, starts_at=EXCLUDED.starts_at, ends_at=EXCLUDED.ends_at,
       all_day=EXCLUDED.all_day, status=EXCLUDED.status, updated_at=now()`,
    [
      randomUUID(),
      sourceId,
      event.id,
      event.summary,
      event.description ?? null,
      event.location ?? null,
      startsAt,
      endsAt,
      allDay,
      event.status ?? "confirmed"
    ]
  );
  return 1;
}

async function stopWatch(calendar: calendar_v3.Calendar, source: Source): Promise<void> {
  if (!source.watch_channel_id || !source.watch_resource_id) return;
  try {
    await calendar.channels.stop({
      requestBody: {
        id: source.watch_channel_id,
        resourceId: source.watch_resource_id
      }
    });
  } catch (error) {
    console.warn("Unable to stop previous Google Calendar watch channel", error);
  }
}

async function ensureWatch(
  calendar: calendar_v3.Calendar,
  source: Source
): Promise<void> {
  if (!source.watch_supported) return;
  const expiration = source.watch_expiration ? new Date(source.watch_expiration).getTime() : 0;
  if (expiration > Date.now() + 60 * 60 * 1000) return;
  await stopWatch(calendar, source);
  const channelToken = randomUUID();
  const result = await calendar.events.watch({
    calendarId: source.provider_calendar_id,
    requestBody: {
      id: randomUUID(),
      type: "web_hook",
      address: webhookAddress(),
      token: channelToken,
      expiration: String(Date.now() + 6 * 24 * 60 * 60 * 1000)
    }
  });
  if (!result.data.id || !result.data.resourceId || !result.data.expiration) {
    throw new Error(`Google did not return a complete watch channel for ${source.provider_calendar_id}`);
  }
  await db.query(
    `UPDATE calendar_sources
        SET watch_channel_id = $1,
            watch_resource_id = $2,
            watch_channel_token = $3,
            watch_expiration = to_timestamp($4 / 1000.0),
            sync_error = NULL
      WHERE id = $5`,
    [result.data.id, result.data.resourceId, channelToken, result.data.expiration, source.id]
  );
}

async function syncSource(
  calendar: calendar_v3.Calendar,
  source: Source,
  forceFullSync = false
): Promise<number> {
  if (!forceFullSync && !source.sync_token && source.last_synced_at) {
    try {
      await ensureWatch(calendar, source);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("Push notifications are not supported")) {
        throw error;
      }
      await db.query(
        "UPDATE calendar_sources SET watch_supported = false, sync_error = NULL WHERE id = $1",
        [source.id]
      );
    }
    return 0;
  }
  try {
    let pageToken: string | undefined;
    let nextSyncToken: string | undefined;
    let eventCount = 0;
    do {
      const response = await calendar.events.list({
        calendarId: source.provider_calendar_id,
        maxResults: 2500,
        pageToken,
        ...(source.sync_token
          ? { syncToken: source.sync_token, showDeleted: true, singleEvents: true }
          : {
              timeMin: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
              timeMax: new Date(Date.now() + 366 * 24 * 60 * 60 * 1000).toISOString(),
              singleEvents: true,
              showDeleted: true,
              orderBy: "startTime" as const
            })
      });
      for (const event of response.data.items ?? []) {
        eventCount += await saveEvent(source.id, event);
      }
      pageToken = response.data.nextPageToken ?? undefined;
      nextSyncToken = response.data.nextSyncToken ?? nextSyncToken;
    } while (pageToken);
    if (source.sync_token && !nextSyncToken) {
      throw new Error(`Google did not return a sync token for ${source.provider_calendar_id}`);
    }
    await db.query(
      `UPDATE calendar_sources
          SET sync_token = $1, last_synced_at = now(), sync_error = NULL
        WHERE id = $2`,
      [nextSyncToken ?? null, source.id]
    );
    try {
      await ensureWatch(calendar, {
        ...source,
        sync_token: nextSyncToken ?? null
      });
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("Push notifications are not supported")) {
        throw error;
      }
      await db.query(
        "UPDATE calendar_sources SET watch_supported = false, sync_error = NULL WHERE id = $1",
        [source.id]
      );
    }
    return eventCount;
  } catch (error) {
    if (isGone(error) && source.sync_token) {
      await db.query("UPDATE calendar_sources SET sync_token = NULL WHERE id = $1", [source.id]);
      return syncSource(calendar, { ...source, sync_token: null }, true);
    }
    const message = error instanceof Error ? error.message : "Unknown Google Calendar sync error";
    await db.query("UPDATE calendar_sources SET sync_error = $1 WHERE id = $2", [message, source.id]);
    throw error;
  }
}

export async function syncAllConnections(): Promise<SyncResult> {
  const connections = await db.query<Connection>(
    `SELECT id, access_token, refresh_token, expiry_date
       FROM calendar_connections
      WHERE workspace_id = $1`,
    [WORKSPACE_ID]
  );
  const result: SyncResult = { events: 0, sources: 0, errors: [] };
  for (const connection of connections.rows) {
    try {
      const calendar = calendarClient(connection);
      const calendars = await calendar.calendarList.list({ showDeleted: false });
      for (const item of calendars.data.items ?? []) {
        if (!item.id || !item.summary) continue;
        const sourceResult = await db.query<Source>(
          `INSERT INTO calendar_sources (id, connection_id, provider_calendar_id, name, color)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (connection_id, provider_calendar_id)
           DO UPDATE SET name = EXCLUDED.name, color = EXCLUDED.color
           RETURNING id, connection_id, provider_calendar_id, sync_token,
                     watch_channel_id, watch_resource_id, watch_channel_token,
                     watch_expiration::text AS watch_expiration,
                     watch_supported,
                     last_synced_at::text AS last_synced_at`,
          [randomUUID(), connection.id, item.id, item.summary, item.backgroundColor ?? null]
        );
        const source = sourceResult.rows[0];
        result.sources += 1;
        result.events += await syncSource(calendar, source);
      }
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : "Unknown Google Calendar connection error");
    }
  }
  return result;
}

export async function syncSourceByChannel(channelId: string, resourceId: string, token: string): Promise<number> {
  const sourceResult = await db.query<Source & Connection>(
    `SELECT s.id, s.connection_id, s.provider_calendar_id, s.sync_token,
            s.watch_channel_id, s.watch_resource_id, s.watch_channel_token,
            s.watch_expiration::text AS watch_expiration,
            s.watch_supported,
            s.last_synced_at::text AS last_synced_at,
            c.access_token, c.refresh_token, c.expiry_date
       FROM calendar_sources s
       JOIN calendar_connections c ON c.id = s.connection_id
      WHERE c.workspace_id = $1
        AND s.watch_channel_id = $2
        AND s.watch_resource_id = $3
        AND s.watch_channel_token = $4`,
    [WORKSPACE_ID, channelId, resourceId, token]
  );
  const row = sourceResult.rows[0];
  if (!row) throw new Error("Unknown Google Calendar notification channel");
  return syncSource(calendarClient(row), row, true);
}
