import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { WORKSPACE_ID } from "@/lib/constants";

export async function GET(request: Request) {
  if (!(await getSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const date = new URL(request.url).searchParams.get("date");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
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
            AND e.starts_at < (($2::date::timestamp + interval '1 day') AT TIME ZONE 'UTC')
            AND e.ends_at > ($2::date::timestamp AT TIME ZONE 'UTC'))
          OR
          (e.all_day = false
            AND e.starts_at < (($2::date::timestamp + interval '1 day') AT TIME ZONE w.timezone)
            AND e.ends_at > ($2::date::timestamp AT TIME ZONE w.timezone))
        )
        AND e.status != 'cancelled'
      ORDER BY e.all_day DESC, e.starts_at`,
    [WORKSPACE_ID, date]
  );
  return NextResponse.json({ events: result.rows });
}
