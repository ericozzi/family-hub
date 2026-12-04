import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { WORKSPACE_ID } from "@/lib/constants";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const body = (await request.json()) as {
    status?: "pending" | "completed" | "skipped";
    assignedPersonId?: string | null;
    signupPersonId?: string;
    withdrawPersonId?: string;
  };
  if (body.status && !["pending", "completed", "skipped"].includes(body.status)) {
    return NextResponse.json({ error: "Invalid task status" }, { status: 400 });
  }
  if (body.signupPersonId || body.withdrawPersonId) {
    if (body.signupPersonId && body.withdrawPersonId) {
      return NextResponse.json({ error: "Choose sign-up or withdrawal, not both" }, { status: 400 });
    }
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const instance = await client.query<{ required_people: number; assigned_person_id: string | null }>(
        `SELECT t.required_people, i.assigned_person_id
           FROM task_instances i
           JOIN task_templates t ON t.id = i.template_id
          WHERE i.id = $1 AND t.workspace_id = $2
          FOR UPDATE`,
        [id, WORKSPACE_ID]
      );
      if (!instance.rows[0]) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Task not found" }, { status: 404 });
      }
      const personId = body.signupPersonId ?? body.withdrawPersonId;
      const person = await client.query(
        "SELECT id FROM people WHERE id = $1 AND workspace_id = $2",
        [personId, WORKSPACE_ID]
      );
      if (!person.rows[0]) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Person not found" }, { status: 404 });
      }
      if (body.signupPersonId) {
        const count = await client.query<{ count: string }>(
          `SELECT COUNT(DISTINCT person_id)::text AS count
             FROM (
               SELECT assigned_person_id AS person_id
                 FROM task_instances
                WHERE id = $1 AND assigned_person_id IS NOT NULL
               UNION
               SELECT person_id
                 FROM task_instance_assignees
                WHERE task_instance_id = $1
             ) participants`,
          [id]
        );
        if (Number(count.rows[0].count) >= instance.rows[0].required_people) {
          await client.query("ROLLBACK");
          return NextResponse.json({ error: "This job already has all required participants" }, { status: 409 });
        }
        await client.query(
          `INSERT INTO task_instance_assignees (task_instance_id, person_id)
           VALUES ($1, $2)
           ON CONFLICT (task_instance_id, person_id) DO NOTHING`,
          [id, personId]
        );
      } else {
        await client.query(
          "DELETE FROM task_instance_assignees WHERE task_instance_id = $1 AND person_id = $2",
          [id, personId]
        );
      }
      await client.query("COMMIT");
      return NextResponse.json({ ok: true });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  const result = await db.query(
    `UPDATE task_instances i
        SET status = COALESCE($1, status),
            assigned_person_id = COALESCE($2::uuid, assigned_person_id),
            completed_at = CASE WHEN $1 = 'completed' THEN now() WHEN $1 = 'pending' THEN NULL ELSE completed_at END,
            completed_by = CASE WHEN $1 = 'completed' THEN $3 ELSE completed_by END,
            updated_at = now()
       FROM task_templates t
      WHERE i.id = $4 AND i.template_id = t.id AND t.workspace_id = $5
      RETURNING i.id, i.status, i.assigned_person_id AS "assignedPersonId"`,
    [body.status ?? null, body.assignedPersonId ?? null, session.email, id, WORKSPACE_ID]
  );
  if (!result.rows[0]) return NextResponse.json({ error: "Task not found" }, { status: 404 });
  return NextResponse.json({ task: result.rows[0] });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const result = await db.query(
    `DELETE FROM task_templates t
      WHERE t.workspace_id = $1
        AND t.id = (
          SELECT i.template_id
            FROM task_instances i
           WHERE i.id = $2
        )
      RETURNING t.id`,
    [WORKSPACE_ID, id]
  );
  if (!result.rows[0]) return NextResponse.json({ error: "Task not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
