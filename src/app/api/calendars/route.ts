import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { WORKSPACE_ID } from "@/lib/constants";

export async function GET() {
  if (!(await getSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const result = await db.query(
    `SELECT s.id, s.name, s.color, s.visible, c.account_email AS "accountEmail"
       FROM calendar_sources s
       JOIN calendar_connections c ON c.id = s.connection_id
      WHERE c.workspace_id = $1
      ORDER BY c.account_email, s.name`,
    [WORKSPACE_ID]
  );
  return NextResponse.json({ calendars: result.rows });
}

export async function PATCH(request: Request) {
  if (!(await getSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json()) as { id?: string; visible?: boolean };
  if (!body.id || typeof body.visible !== "boolean") {
    return NextResponse.json({ error: "id and visible are required" }, { status: 400 });
  }
  const result = await db.query(
    `UPDATE calendar_sources s
        SET visible = $1
       FROM calendar_connections c
      WHERE s.id = $2 AND s.connection_id = c.id AND c.workspace_id = $3
      RETURNING s.id, s.visible`,
    [body.visible, body.id, WORKSPACE_ID]
  );
  if (result.rowCount === 0) return NextResponse.json({ error: "Calendar not found" }, { status: 404 });
  return NextResponse.json({ calendar: result.rows[0] });
}
