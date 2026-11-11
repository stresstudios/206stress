import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { serverEnv } from "@/lib/env";
import { revokeToken } from "@/lib/google/oauth";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * POST /api/google/disconnect — revokes the grant at Google and deletes the
 * stored tokens. Services that require this person stop showing slots until
 * they link again.
 */
export async function POST() {
  const user = await requireRole("employee", "admin");
  if (user instanceof NextResponse) return user;

  const admin = createAdminClient();
  const { data } = await admin
    .from("staff_calendar_connections")
    .select("refresh_token_enc")
    .eq("staff_id", user.id)
    .maybeSingle();

  if (data) {
    try {
      await revokeToken(decryptSecret(data.refresh_token_enc));
    } catch (err) {
      console.error("[google disconnect] revoke failed", err);
    }
    await admin.from("staff_calendar_connections").delete().eq("staff_id", user.id);
  }
  return NextResponse.redirect(`${serverEnv.appUrl}/dashboard?calendar=unlinked`, 303);
}
