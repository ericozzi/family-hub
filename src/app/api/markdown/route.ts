import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { WORKSPACE_ID } from "@/lib/constants";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const result = await db.query(
    `SELECT content, updated_at AS "updatedAt"
       FROM markdown_documents
      WHERE workspace_id = $1`,
    [WORKSPACE_ID]
  );
  return NextResponse.json({
    content: result.rows[0]?.content ?? "",
    updatedAt: result.rows[0]?.updatedAt ?? null,
    canEdit: session.role === "admin"
  });
}

export async function PUT(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.role !== "admin") return NextResponse.json({ error: "Administrator access required" }, { status: 403 });

  const body = (await request.json()) as { content?: unknown };
  if (typeof body.content !== "string") {
    return NextResponse.json({ error: "content must be a string" }, { status: 400 });
  }
  if (body.content.length > 200_000) {
    return NextResponse.json({ error: "Markdown content must be 200,000 characters or fewer" }, { status: 413 });
  }

  const result = await db.query(
    `INSERT INTO markdown_documents (workspace_id, content, updated_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (workspace_id) DO UPDATE
       SET content = EXCLUDED.content, updated_by = EXCLUDED.updated_by, updated_at = now()
     RETURNING content, updated_at AS "updatedAt"`,
    [WORKSPACE_ID, body.content, session.userId]
  );
  return NextResponse.json({ ...result.rows[0], canEdit: true });
}
