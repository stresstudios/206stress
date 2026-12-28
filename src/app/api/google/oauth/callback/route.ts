import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser, isStaff } from "@/lib/auth";
import { addUpcomingSessions } from "@/lib/bookings";
import { encryptSecret, safeEqual, verifyPayload } from "@/lib/crypto";
import { serverEnv } from "@/lib/env";
import {
  EVENTS_SCOPE,
  FREEBUSY_SCOPE,
  emailFromIdToken,
  exchangeCode,
  GoogleAuthError,
} from "@/lib/google/oauth";
import { safeReturnPath, type ReturnPath } from "@/lib/google/return-path";
import { createAdminClient } from "@/lib/supabase/server";
import type { CalendarConnection } from "@/lib/types";

const NONCE_COOKIE = "g_oauth_nonce";

function back(ret: ReturnPath, status: string) {
  const res = NextResponse.redirect(
    `${serverEnv.appUrl}${ret}?calendar=${status}`,
  );
  res.cookies.delete({ name: NONCE_COOKIE, path: "/api/google/oauth" });
  return res;
}

/**
 * GET /api/google/oauth/callback — stores the encrypted tokens for one
 * Google account. Connecting the same account again refreshes it in place.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const state = verifyPayload<{ uid: string; nonce: string; ret: string; exp: number }>(
    params.get("state") ?? "",
  );
  const ret = safeReturnPath(state?.ret);

  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(`${serverEnv.appUrl}/login?next=${ret}`);
  if (params.get("error")) return back(ret, "denied");

  const nonce = request.cookies.get(NONCE_COOKIE)?.value ?? "";
  const code = params.get("code");
  if (
    !code ||
    !state ||
    state.exp < Date.now() ||
    state.uid !== user.id ||
    !safeEqual(state.nonce, nonce)
  ) {
    return back(ret, "invalid_state");
  }

  try {
    const tokens = await exchangeCode(code);
    const granted = tokens.scope?.split(" ") ?? [];
    const staff = isStaff(user);
    const canAdd = granted.includes(EVENTS_SCOPE);
    const canCheck = granted.includes(FREEBUSY_SCOPE);
    // Staff need free/busy so bookings avoid their events; everyone needs
    // event access, since adding sessions is the point for customers.
    if (!tokens.refresh_token || !canAdd || (staff && !canCheck)) {
      return back(ret, "missing_permission");
    }

    const admin = createAdminClient();
    const googleEmail = emailFromIdToken(tokens.id_token) ?? user.email ?? "unknown";
    const { data: existing } = await admin
      .from("calendar_connections")
      .select("id")
      .eq("user_id", user.id)
      .eq("google_email", googleEmail)
      .maybeSingle();

    const { data: conn, error } = await admin
      .from("calendar_connections")
      .upsert(
        {
          user_id: user.id,
          google_email: googleEmail,
          refresh_token_enc: encryptSecret(tokens.refresh_token),
          access_token_enc: encryptSecret(tokens.access_token),
          access_token_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
          is_active: true,
          last_error: null,
          can_check: canCheck,
          // A new staff calendar blocks bookings by default; reconnecting
          // keeps whatever the person chose before (if still permitted).
          ...(existing
            ? canCheck
              ? {}
              : { check_conflicts: false }
            : { check_conflicts: staff && canCheck, add_sessions: true }),
        },
        { onConflict: "user_id,google_email" },
      )
      .select("*")
      .single();
    if (error) throw new Error(error.message);

    await addUpcomingSessions(admin, conn as CalendarConnection).catch((err) =>
      console.error("[google oauth callback] backfill", err),
    );
    return back(ret, existing ? "renewed" : "linked");
  } catch (err) {
    console.error("[google oauth callback]", err);
    if (err instanceof GoogleAuthError) {
      // The site's Google credentials don't match the OAuth client.
      if (["invalid_client", "unauthorized_client", "redirect_uri_mismatch"].includes(err.code)) {
        return back(ret, "google_config");
      }
      // The code was already used or took too long to come back.
      if (err.code === "invalid_grant") return back(ret, "invalid_state");
    }
    return back(ret, "save_failed");
  }
}
