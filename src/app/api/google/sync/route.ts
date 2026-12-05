import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { syncAllConnections } from "@/lib/google-calendar-sync";

export async function POST() {
  if (!(await getSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const result = await syncAllConnections();
  return NextResponse.json(result, { status: result.errors.length ? 207 : 200 });
}
