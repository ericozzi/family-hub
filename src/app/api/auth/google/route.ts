import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { google } from "googleapis";
import { GOOGLE_STATE_COOKIE } from "@/lib/google-auth";

function configured() {
  return process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_AUTH_REDIRECT_URI;
}

export async function GET(request: Request) {
  if (!configured()) {
    return NextResponse.json({ error: "Google OAuth is not configured." }, { status: 503 });
  }
  const state = randomUUID();
  const client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_AUTH_REDIRECT_URI
  );
  const url = client.generateAuthUrl({
    access_type: "online",
    prompt: "select_account",
    scope: ["openid", "email", "profile"],
    state
  });
  const response = NextResponse.redirect(url);
  response.cookies.set(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true" || process.env.APP_URL?.startsWith("https://") === true,
    path: "/",
    maxAge: 10 * 60
  });
  return response;
}
