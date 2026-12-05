import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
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
        const signup = await client.query(
          `INSERT INTO task_instance_assignees (task_instance_id, person_id)
           VALUES ($1, $2)
           ON CONFLICT (task_instance_id, person_id) DO NOTHING
           RETURNING person_id`,
          [id, personId]
        );
        if (signup.rows[0]) {
          await client.query(
            `INSERT INTO task_history
               (id, task_instance_id, action, actor, person_id)
             VALUES ($1, $2, 'signed_up', $3, $4)`,
            [randomUUID(), id, session.email, personId]
          );
        }
      } else {
        const withdrawal = await client.query(
          "DELETE FROM task_instance_assignees WHERE task_instance_id = $1 AND person_id = $2",
          [id, personId]
        );
        if (withdrawal.rowCount) {
          await client.query(
            `INSERT INTO task_history
               (id, task_instance_id, action, actor, person_id)
             VALUES ($1, $2, 'withdrew', $3, $4)`,
            [randomUUID(), id, session.email, personId]
          );
        }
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
  const hasAssignmentChange = Object.prototype.hasOwnProperty.call(body, "assignedPersonId");
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{
      status: string;
      assigned_person_id: string | null;
    }>(
      `SELECT i.status, i.assigned_person_id
         FROM task_instances i
         JOIN task_templates t ON t.id = i.template_id
        WHERE i.id = $1 AND t.workspace_id = $2
        FOR UPDATE`,
      [id, WORKSPACE_ID]
    );
    if (!current.rows[0]) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Task not found" }, { status: 404 });
    }
    const previous = current.rows[0];
    const nextStatus = body.status ?? previous.status;
    const nextAssignedPersonId = hasAssignmentChange ? body.assignedPersonId ?? null : previous.assigned_person_id;
    if (hasAssignmentChange && nextAssignedPersonId) {
      const person = await client.query(
        "SELECT id FROM people WHERE id = $1 AND workspace_id = $2",
        [nextAssignedPersonId, WORKSPACE_ID]
      );
      if (!person.rows[0]) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Person not found" }, { status: 404 });
      }
    }
    const result = await client.query(
      `UPDATE task_instances
          SET status = $1,
              assigned_person_id = $2::uuid,
              completed_at = CASE WHEN $1 = 'completed' THEN now() WHEN $1 = 'pending' THEN NULL ELSE completed_at END,
              completed_by = CASE WHEN $1 = 'completed' THEN $3 ELSE completed_by END,
              updated_at = now()
        WHERE id = $4
        RETURNING id, status, assigned_person_id AS "assignedPersonId"`,
      [nextStatus, nextAssignedPersonId, session.email, id]
    );
    if (previous.status !== nextStatus) {
      await client.query(
        `INSERT INTO task_history
           (id, task_instance_id, action, actor, previous_status, new_status)
         VALUES ($1, $2, 'status_changed', $3, $4, $5)`,
        [randomUUID(), id, session.email, previous.status, nextStatus]
      );
    }
    if (previous.assigned_person_id !== nextAssignedPersonId) {
      await client.query(
        `INSERT INTO task_history
           (id, task_instance_id, action, actor, previous_assigned_person_id, new_assigned_person_id)
         VALUES ($1, $2, 'reassigned', $3, $4, $5)`,
        [randomUUID(), id, session.email, previous.assigned_person_id, nextAssignedPersonId]
      );
    }
    await client.query("COMMIT");
    return NextResponse.json({ task: result.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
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
