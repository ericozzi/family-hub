import { NextResponse } from "next/server";
import { sessionCookie } from "@/lib/auth";

export async function POST() {
  const response = NextResponse.redirect(new URL("/login", process.env.APP_URL ?? "http://localhost:3000"));
  response.cookies.delete(sessionCookie);
  return response;
}
