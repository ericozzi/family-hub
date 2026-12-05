import { NextResponse } from "next/server";
import { syncSourceByChannel } from "@/lib/google-calendar-sync";

export async function POST(request: Request) {
  const headers = request.headers;
  const channelId = headers.get("x-goog-channel-id");
  const resourceId = headers.get("x-goog-resource-id");
  const token = headers.get("x-goog-channel-token");
  if (!channelId || !resourceId || !token) {
    return new NextResponse(null, { status: 204 });
  }
  try {
    const events = await syncSourceByChannel(channelId, resourceId, token);
    return NextResponse.json({ ok: true, events });
  } catch (error) {
    console.error("Google Calendar notification sync failed", error);
    return new NextResponse(null, { status: 204 });
  }
}
