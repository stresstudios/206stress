import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser, isStaff } from "@/lib/auth";
import { signPayload } from "@/lib/crypto";
import { serverEnv } from "@/lib/env";
import { buildConsentUrl, calendarScopes } from "@/lib/google/oauth";
import { safeReturnPath } from "@/lib/google/return-path";

const OAUTH_NONCE_COOKIE = "g_oauth_nonce";

/**
 * GET /api/google/oauth/start?return=/account — any signed-in user. Sends
 * them to Google's consent screen to connect a calendar. Staff are also
 * asked for free/busy access; customers only for adding events.
 */
export async function GET(request: NextRequest) {
  const ret = safeReturnPath(request.nextUrl.searchParams.get("return"));
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.redirect(`${serverEnv.appUrl}/login?next=${encodeURIComponent(ret)}`);
  }

  // `state` is signed, expires, and is bound both to this user and to a
  // nonce held in an httpOnly cookie, so a callback cannot be forged or
  // replayed into someone else's session.
  const nonce = randomBytes(16).toString("base64url");
  const state = signPayload({ uid: user.id, nonce, ret, exp: Date.now() + 10 * 60_000 });

  const response = NextResponse.redirect(buildConsentUrl(state, calendarScopes(isStaff(user))));
  response.cookies.set(OAUTH_NONCE_COOKIE, nonce, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 600,
    path: "/api/google/oauth",
  });
  return response;
}
