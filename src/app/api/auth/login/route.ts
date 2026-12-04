import { NextResponse } from "next/server";
import { createSession, sessionCookie } from "@/lib/auth";

export async function POST(request: Request) {
  const body = (await request.json()) as { email?: string; password?: string };
  const email = body.email;
  if (!email || email !== process.env.ADMIN_EMAIL || body.password !== process.env.ADMIN_PASSWORD) {
    return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(sessionCookie, createSession(email), {
    httpOnly: true, sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true" || process.env.APP_URL?.startsWith("https://") === true,
    path: "/", maxAge: 60 * 60 * 24 * 14
  });
  return response;
}
