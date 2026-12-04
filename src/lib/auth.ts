import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";

const COOKIE_NAME = "family_hub_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;

export type UserRole = "admin" | "user";
export type Session = { userId: string; email: string; role: UserRole };

function secret(): string {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 characters");
  }
  return value;
}

function sign(value: string): string {
  return createHmac("sha256", secret()).update(value).digest("base64url");
}

export function createSession(user: Session): string {
  const payload = Buffer.from(
    JSON.stringify({ ...user, expiresAt: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS })
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifySession(value: string | undefined): Session | null {
  if (!value) return null;
  const [payload, signature] = value.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload);
  if (signature.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<Session> & {
      expiresAt?: number;
    };
    if (!parsed.userId || !parsed.email || !parsed.role ||
        !["admin", "user"].includes(parsed.role) ||
        !parsed.expiresAt || parsed.expiresAt < Date.now() / 1000) return null;
    return { userId: parsed.userId, email: parsed.email, role: parsed.role };
  } catch {
    return null;
  }
}

export async function getSession(): Promise<Session | null> {
  return verifySession((await cookies()).get(COOKIE_NAME)?.value);
}

export const sessionCookie = COOKIE_NAME;
