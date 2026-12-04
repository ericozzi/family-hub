import { NextResponse } from "next/server";
import { google } from "googleapis";
import { randomUUID } from "node:crypto";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { WORKSPACE_ID } from "@/lib/constants";
import { decryptSecret } from "@/lib/secrets";

export async function POST() {
  if (!(await getSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const connections = await db.query("SELECT * FROM calendar_connections WHERE workspace_id = $1", [WORKSPACE_ID]);
  let eventCount = 0;
  for (const connection of connections.rows) {
    const auth = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, process.env.GOOGLE_REDIRECT_URI);
    auth.setCredentials({ access_token: decryptSecret(connection.access_token), refresh_token: decryptSecret(connection.refresh_token), expiry_date: connection.expiry_date });
    const calendar = google.calendar({ version: "v3", auth });
    const calendars = await calendar.calendarList.list({ showDeleted: false });
    for (const item of calendars.data.items ?? []) {
      if (!item.id || !item.summary) continue;
      const source = await db.query(
        `INSERT INTO calendar_sources (id, connection_id, provider_calendar_id, name, color)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (connection_id, provider_calendar_id)
         DO UPDATE SET name = EXCLUDED.name, color = EXCLUDED.color
         RETURNING id`,
        [randomUUID(), connection.id, item.id, item.summary, item.backgroundColor ?? null]
      );
      const timeMin = new Date();
      timeMin.setDate(timeMin.getDate() - 1);
      const timeMax = new Date();
      timeMax.setDate(timeMax.getDate() + 366);
      const events = await calendar.events.list({
        calendarId: item.id,
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        singleEvents: true,
        showDeleted: true,
        maxResults: 2500,
        orderBy: "startTime"
      });
      for (const event of events.data.items ?? []) {
        if (!event.id || !event.summary || !event.start || !event.end) continue;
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
          [randomUUID(), source.rows[0].id, event.id, event.summary, event.description ?? null, event.location ?? null, startsAt, endsAt, allDay, event.status ?? "confirmed"]
        );
        eventCount += 1;
      }
    }
  }
  return NextResponse.json({ events: eventCount });
}
