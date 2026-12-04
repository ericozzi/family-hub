import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { WORKSPACE_ID } from "@/lib/constants";

export async function GET(request: Request) {
  if (!(await getSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const date = params.get("date");
  const from = params.get("from") ?? date;
  const to = params.get("to") ?? date;
  const isDate = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
  if (!isDate(from) || (!isDate(to) && !date) || (date && !isDate(date))) {
    return NextResponse.json({ error: "date or from/to must be YYYY-MM-DD" }, { status: 400 });
  }
  const end = date
    ? new Date(`${date}T00:00:00Z`)
    : to
      ? new Date(`${to}T00:00:00Z`)
      : null;
  if (end) end.setUTCDate(end.getUTCDate() + (date ? 1 : 0));
  const endDate = date ? end?.toISOString().slice(0, 10) : to;
  if (!endDate) {
    return NextResponse.json({ error: "date or from/to must be YYYY-MM-DD" }, { status: 400 });
  }
  if (from >= endDate) {
    return NextResponse.json({ error: "to must be after from" }, { status: 400 });
  }
  const result = await db.query(
    `SELECT e.id, e.title, e.starts_at AS "startsAt", e.ends_at AS "endsAt",
            e.all_day AS "allDay", s.name AS "calendarName", s.color, e.location
       FROM calendar_events e
       JOIN calendar_sources s ON s.id = e.source_id
       JOIN calendar_connections c ON c.id = s.connection_id
       JOIN workspaces w ON w.id = c.workspace_id
      WHERE c.workspace_id = $1 AND s.visible = true
        AND (
          (e.all_day = true
            AND e.starts_at < (($3::date::timestamp) AT TIME ZONE 'UTC')
            AND e.ends_at > ($2::date::timestamp AT TIME ZONE 'UTC'))
          OR
          (e.all_day = false
            AND e.starts_at < (($3::date::timestamp) AT TIME ZONE w.timezone)
            AND e.ends_at > ($2::date::timestamp AT TIME ZONE w.timezone))
        )
        AND e.status != 'cancelled'
      ORDER BY e.all_day DESC, e.starts_at`,
    [WORKSPACE_ID, from, endDate]
  );
  return NextResponse.json({ events: result.rows });
}
