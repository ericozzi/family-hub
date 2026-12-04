import { NextResponse } from "next/server";
import { google } from "googleapis";
import { randomUUID } from "node:crypto";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { WORKSPACE_ID } from "@/lib/constants";
import { encryptSecret } from "@/lib/secrets";

export async function GET(request: Request) {
  if (!(await getSession())) return NextResponse.redirect(new URL("/login", request.url));
  const code = new URL(request.url).searchParams.get("code");
  if (!code) return NextResponse.json({ error: "Missing OAuth authorization code" }, { status: 400 });
  const client = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, process.env.GOOGLE_REDIRECT_URI);
  const { tokens } = await client.getToken(code);
  if (!tokens.access_token || !tokens.refresh_token) return NextResponse.json({ error: "Google did not return required tokens" }, { status: 502 });
  client.setCredentials(tokens);
  const oauth2 = google.oauth2({ version: "v2", auth: client });
  const profile = await oauth2.userinfo.get();
  await db.query(
    `INSERT INTO calendar_connections
       (id, workspace_id, provider, account_email, access_token, refresh_token, expiry_date)
     VALUES ($1, $2, 'google', $3, $4, $5, $6)
     ON CONFLICT (workspace_id, provider, account_email)
     DO UPDATE SET access_token = EXCLUDED.access_token,
                   refresh_token = EXCLUDED.refresh_token,
                   expiry_date = EXCLUDED.expiry_date`,
    [randomUUID(), WORKSPACE_ID, profile.data.email, encryptSecret(tokens.access_token), encryptSecret(tokens.refresh_token), tokens.expiry_date ?? null]
  );
  const appUrl = process.env.APP_URL;
  if (!appUrl) return NextResponse.json({ error: "APP_URL is not configured" }, { status: 500 });
  return NextResponse.redirect(new URL("/dashboard", appUrl));
}
