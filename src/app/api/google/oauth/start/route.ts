import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { signPayload } from "@/lib/crypto";
import { buildConsentUrl } from "@/lib/google/oauth";

const OAUTH_NONCE_COOKIE = "g_oauth_nonce";

/** GET /api/google/oauth/start — staff only. Sends them to Google's consent screen. */
export async function GET() {
  const user = await requireRole("employee", "admin");
  if (user instanceof NextResponse) return user;

  // `state` is signed, expires, and is bound both to this user and to a
  // nonce held in an httpOnly cookie, so a callback cannot be forged or
  // replayed into someone else's session.
  const nonce = randomBytes(16).toString("base64url");
  const state = signPayload({ uid: user.id, nonce, exp: Date.now() + 10 * 60_000 });

  const response = NextResponse.redirect(buildConsentUrl(state));
  response.cookies.set(OAUTH_NONCE_COOKIE, nonce, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 600,
    path: "/api/google/oauth",
  });
  return response;
}
