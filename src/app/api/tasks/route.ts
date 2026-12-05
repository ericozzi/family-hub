import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { WORKSPACE_ID } from "@/lib/constants";

type ScheduleType = "once" | "daily" | "weekly" | "weekly_assignment" | "non_school_weekly";

type Template = {
  id: string;
  title: string;
  description: string | null;
  schedule_type: ScheduleType;
  due_date: string | null;
  weekdays: number[];
  assigned_person_ids: string[];
  reward_cents: number | null;
  required_people: number;
  created_at: string;
};

function isDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function addDays(value: string, amount: number): string {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function weekday(value: string): number {
  return new Date(`${value}T12:00:00Z`).getUTCDay();
}

function mondayOfWeek(value: string): string {
  const date = new Date(`${value}T12:00:00Z`);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday);
  return date.toISOString().slice(0, 10);
}

function weekOccurrenceIndex(template: Template, dueDate: string): number {
  const firstWeek = mondayOfWeek(template.created_at.slice(0, 10));
  const currentWeek = mondayOfWeek(dueDate);
  const first = new Date(`${firstWeek}T12:00:00Z`);
  const current = new Date(`${currentWeek}T12:00:00Z`);
  return Math.max(0, Math.floor((current.getTime() - first.getTime()) / 604800000));
}

function occurrenceIndex(template: Template, dueDate: string): number {
  if (template.schedule_type === "once") return 0;
  if (template.schedule_type === "weekly_assignment" || template.schedule_type === "non_school_weekly") {
    return weekOccurrenceIndex(template, dueDate);
  }
  const start = template.created_at.slice(0, 10);
  let index = 0;
  for (let current = start; current <= dueDate; current = addDays(current, 1)) {
    if (template.schedule_type === "daily" || template.weekdays.includes(weekday(current))) {
      if (current === dueDate) return index;
      index += 1;
    }
  }
  return index;
}

function appliesOn(template: Template, date: string): boolean {
  if (template.schedule_type === "once") return template.due_date === date;
  if (template.schedule_type === "daily") return true;
  if (template.schedule_type === "weekly_assignment") return true;
  if (template.schedule_type === "non_school_weekly") return [0, 6].includes(weekday(date));
  return template.weekdays.includes(weekday(date));
}

async function ensureInstances(templates: Template[], from: string, to: string) {
  for (const template of templates) {
    for (let date = from; date < to; date = addDays(date, 1)) {
      if (!appliesOn(template, date)) continue;
      const assignees = template.assigned_person_ids;
      const index = occurrenceIndex(template, date);
      const assignedPersonId = assignees.length ? assignees[index % assignees.length] : null;
      await db.query(
        `INSERT INTO task_instances (id, template_id, due_date, assigned_person_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (template_id, due_date) DO NOTHING`,
        [randomUUID(), template.id, date, assignedPersonId]
      );
    }
  }
}

export async function GET(request: Request) {
  if (!(await getSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  if (!isDate(from) || !isDate(to) || from >= to) {
    return NextResponse.json({ error: "from and to must be YYYY-MM-DD with to after from" }, { status: 400 });
  }
  const templatesResult = await db.query<Template>(
    `SELECT id, title, description, schedule_type, due_date::text AS due_date, weekdays,
            assigned_person_ids, reward_cents, required_people, created_at::text AS created_at
       FROM task_templates
      WHERE workspace_id = $1 AND active = true`,
    [WORKSPACE_ID]
  );
  await ensureInstances(templatesResult.rows, from, to);
  const result = await db.query(
    `SELECT i.id, i.due_date AS "dueDate", i.status, i.completed_at AS "completedAt",
            t.id AS "templateId", t.title, t.description,
            t.reward_cents AS "rewardCents", t.required_people AS "requiredPeople",
            COALESCE(participants.assignees, '[]'::json) AS assignees,
            COALESCE(history.entries, '[]'::json) AS history
       FROM task_instances i
       JOIN task_templates t ON t.id = i.template_id
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'id', participant.id,
           'name', participant.name,
           'isSignup', participant."isSignup"
         ) ORDER BY participant.name) AS assignees
           FROM (
             SELECT p.id, p.name, false AS "isSignup"
               FROM people p
              WHERE p.id = i.assigned_person_id
             UNION
             SELECT p.id, p.name, true AS "isSignup"
               FROM people p
               JOIN task_instance_assignees a ON a.person_id = p.id
              WHERE a.task_instance_id = i.id
           ) participant
       ) participants ON true
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'id', h.id,
           'action', h.action,
           'actor', h.actor,
           'previousStatus', h.previous_status,
           'newStatus', h.new_status,
           'previousAssignedPersonId', h.previous_assigned_person_id,
           'newAssignedPersonId', h.new_assigned_person_id,
           'personId', h.person_id,
           'createdAt', h.created_at
         ) ORDER BY h.created_at DESC) AS entries
           FROM task_history h
          WHERE h.task_instance_id = i.id
       ) history ON true
      WHERE t.workspace_id = $1 AND i.due_date >= $2 AND i.due_date < $3
      ORDER BY i.due_date, i.status, t.title`,
    [WORKSPACE_ID, from, to]
  );
  const people = await db.query(
    "SELECT id, name FROM people WHERE workspace_id = $1 ORDER BY name",
    [WORKSPACE_ID]
  );
  return NextResponse.json({ tasks: result.rows, people: people.rows });
}

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json()) as {
    title?: string;
    description?: string;
    scheduleType?: ScheduleType;
    dueDate?: string;
    weekdays?: number[];
    assignees?: string[];
    rewardCents?: number | null;
    requiredPeople?: number;
  };
  if (!body.title?.trim() || !body.scheduleType || !["once", "daily", "weekly", "weekly_assignment", "non_school_weekly"].includes(body.scheduleType)) {
    return NextResponse.json({ error: "title and a valid scheduleType are required" }, { status: 400 });
  }
  if (body.scheduleType === "once" && !isDate(body.dueDate)) {
    return NextResponse.json({ error: "A one-time task requires dueDate" }, { status: 400 });
  }
  const weekdays = body.scheduleType === "weekly" ? [...new Set(body.weekdays ?? [])].filter((day) => day >= 0 && day <= 6) : [];
  if (body.scheduleType === "weekly" && weekdays.length === 0) {
    return NextResponse.json({ error: "A weekly task requires at least one weekday" }, { status: 400 });
  }
  const names = [...new Set((body.assignees ?? []).map((name) => name.trim()).filter(Boolean))];
  if (body.requiredPeople !== undefined &&
      (!Number.isInteger(body.requiredPeople) || body.requiredPeople < 1)) {
    return NextResponse.json({ error: "requiredPeople must be a positive integer" }, { status: 400 });
  }
  const requiredPeople = body.requiredPeople ?? 1;
  const rewardCents = body.rewardCents == null ? null : body.rewardCents;
  if (rewardCents !== null && (!Number.isInteger(rewardCents) || rewardCents < 0)) {
    return NextResponse.json({ error: "rewardCents must be a non-negative integer" }, { status: 400 });
  }
  const personIds: string[] = [];
  for (const name of names) {
    const existing = await db.query<{ id: string }>(
      "SELECT id FROM people WHERE workspace_id = $1 AND lower(name) = lower($2) LIMIT 1",
      [WORKSPACE_ID, name]
    );
    if (existing.rows[0]) {
      personIds.push(existing.rows[0].id);
      continue;
    }
    const id = randomUUID();
    await db.query(
      "INSERT INTO people (id, workspace_id, name) VALUES ($1, $2, $3)",
      [id, WORKSPACE_ID, name]
    );
    personIds.push(id);
  }
  await db.query(
    `INSERT INTO task_templates
       (id, workspace_id, title, description, schedule_type, due_date, weekdays, assigned_person_ids,
        reward_cents, required_people)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [randomUUID(), WORKSPACE_ID, body.title.trim(), body.description?.trim() || null,
      body.scheduleType, body.dueDate ?? null, weekdays, personIds, rewardCents, requiredPeople]
  );
  return NextResponse.json({ ok: true }, { status: 201 });
}
