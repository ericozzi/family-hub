import { NextResponse } from "next/server";
import { syncAllConnections } from "@/lib/google-calendar-sync";

export async function POST(request: Request) {
  const configuredSecret = process.env.CRON_SECRET;
  if (!configuredSecret || request.headers.get("x-cron-secret") !== configuredSecret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await syncAllConnections();
  return NextResponse.json(result, { status: result.errors.length ? 207 : 200 });
}
