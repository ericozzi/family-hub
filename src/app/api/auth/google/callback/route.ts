import { cookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { google } from "googleapis";
import { createSession, sessionCookie } from "@/lib/auth";
import { db } from "@/lib/db";
import { GOOGLE_STATE_COOKIE } from "@/lib/google-auth";

function isAllowedEmail(email: string): boolean {
  const allowedDomain = (process.env.ALLOWED_DOMAIN ?? "example.com").trim().toLowerCase();
  const at = email.lastIndexOf("@");
  return at > 0 && allowedDomain.length > 0 && email.slice(at + 1).toLowerCase() === allowedDomain;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const state = params.get("state");
  const code = params.get("code");
  const stateCookie = (await cookies()).get(GOOGLE_STATE_COOKIE)?.value;
  if (!state || !stateCookie || state !== stateCookie) {
    return NextResponse.json({ error: "Invalid Google sign-in state" }, { status: 400 });
  }
  if (!code) return NextResponse.json({ error: "Missing OAuth authorization code" }, { status: 400 });
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_AUTH_REDIRECT_URI) {
    return NextResponse.json({ error: "Google OAuth is not configured." }, { status: 503 });
  }

  const client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_AUTH_REDIRECT_URI
  );
  let tokens: { access_token?: string | null; refresh_token?: string | null; expiry_date?: number | null };
  try {
    ({ tokens } = await client.getToken(code));
  } catch {
    return NextResponse.json({ error: "Google sign-in expired. Please start sign-in again." }, { status: 400 });
  }
  if (!tokens.access_token) return NextResponse.json({ error: "Google did not return an access token" }, { status: 502 });
  client.setCredentials(tokens);
  const profile = await google.oauth2({ version: "v2", auth: client }).userinfo.get();
  const email = profile.data.email?.trim().toLowerCase();
  if (!email || profile.data.verified_email !== true || !isAllowedEmail(email)) {
    return NextResponse.json({
      error: `Only verified Google accounts from ${process.env.ALLOWED_DOMAIN ?? "example.com"} may access Household Hub.`
    }, { status: 403 });
  }
  if (!profile.data.id) return NextResponse.json({ error: "Google did not return an account identifier" }, { status: 502 });

  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase() || null;
  const result = await db.query<{ userId: string; email: string; role: "admin" | "user" }>(
    `INSERT INTO users (id, google_subject, email, display_name, role)
     VALUES ($1, $2, $3, $4, CASE WHEN $5::text IS NOT NULL AND $3 = $5::text THEN 'admin' ELSE 'user' END)
     ON CONFLICT (email) DO UPDATE SET
       google_subject = EXCLUDED.google_subject,
       display_name = EXCLUDED.display_name,
       role = CASE WHEN $5::text IS NOT NULL AND users.email = $5::text THEN 'admin' ELSE users.role END,
       last_login_at = now()
     RETURNING id AS "userId", email, role`,
    [randomUUID(), profile.data.id, email, profile.data.name?.trim() || email, adminEmail]
  );
  const user = result.rows[0];
  if (!user) return NextResponse.json({ error: "Unable to create user account" }, { status: 500 });

  const response = NextResponse.redirect(new URL("/dashboard", process.env.APP_URL ?? request.url));
  response.cookies.delete(GOOGLE_STATE_COOKIE);
  response.cookies.set(sessionCookie, createSession(user), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true" || process.env.APP_URL?.startsWith("https://") === true,
    path: "/",
    maxAge: 60 * 60 * 24 * 14
  });
  return response;
}
