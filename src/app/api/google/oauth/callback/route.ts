import { NextResponse, type NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { encryptSecret, safeEqual, verifyPayload } from "@/lib/crypto";
import { serverEnv } from "@/lib/env";
import { emailFromIdToken, exchangeCode } from "@/lib/google/oauth";
import { createAdminClient } from "@/lib/supabase/server";

const NONCE_COOKIE = "g_oauth_nonce";

function back(status: string) {
  const res = NextResponse.redirect(`${serverEnv.appUrl}/dashboard?calendar=${status}`);
  res.cookies.delete({ name: NONCE_COOKIE, path: "/api/google/oauth" });
  return res;
}

/** GET /api/google/oauth/callback — stores the staff member's encrypted tokens. */
export async function GET(request: NextRequest) {
  const user = await requireRole("employee", "admin");
  if (user instanceof NextResponse) return user;

  const params = request.nextUrl.searchParams;
  if (params.get("error")) return back("denied");

  const state = verifyPayload<{ uid: string; nonce: string; exp: number }>(params.get("state") ?? "");
  const nonce = request.cookies.get(NONCE_COOKIE)?.value ?? "";
  const code = params.get("code");
  if (
    !code ||
    !state ||
    state.exp < Date.now() ||
    state.uid !== user.id ||
    !safeEqual(state.nonce, nonce)
  ) {
    return back("invalid_state");
  }

  try {
    const tokens = await exchangeCode(code);
    const granted = tokens.scope?.split(" ") ?? [];
    if (!tokens.refresh_token || !granted.some((s) => s.endsWith("/auth/calendar.freebusy"))) {
      // The user unticked calendar access on the consent screen.
      return back("missing_permission");
    }

    const { error } = await createAdminClient()
      .from("staff_calendar_connections")
      .upsert({
        staff_id: user.id,
        google_email: emailFromIdToken(tokens.id_token) ?? user.email ?? "unknown",
        refresh_token_enc: encryptSecret(tokens.refresh_token),
        access_token_enc: encryptSecret(tokens.access_token),
        access_token_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
        is_active: true,
        last_error: null,
      });
    if (error) throw new Error(error.message);
    return back("linked");
  } catch (err) {
    console.error("[google oauth callback]", err);
    return back("error");
  }
}
