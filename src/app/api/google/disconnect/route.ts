import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { serverEnv } from "@/lib/env";
import { revokeToken } from "@/lib/google/oauth";
import { calendarAnchor, safeReturnPath } from "@/lib/google/return-path";
import { createAdminClient } from "@/lib/supabase/server";

const Form = z.object({ connectionId: z.uuid(), return: z.string().optional() });

/**
 * POST /api/google/disconnect — revokes one connected Google account and
 * deletes its tokens. People remove their own; an admin can also remove a
 * team member's broken or stale connection.
 */
export async function POST(request: NextRequest) {
  const user = await requireRole();
  if (user instanceof NextResponse) return user;

  const parsed = Form.safeParse(Object.fromEntries(await request.formData()));
  const ret = safeReturnPath(parsed.success ? parsed.data.return : null);
  const done = (status: string) =>
    NextResponse.redirect(`${serverEnv.appUrl}${ret}?calendar=${status}${calendarAnchor(ret)}`, 303);
  if (!parsed.success) return done("error");

  const admin = createAdminClient();
  const { data } = await admin
    .from("calendar_connections")
    .select("id, user_id, refresh_token_enc")
    .eq("id", parsed.data.connectionId)
    .maybeSingle();
  if (!data || (data.user_id !== user.id && user.role !== "admin")) return done("error");

  try {
    await revokeToken(decryptSecret(data.refresh_token_enc));
  } catch (err) {
    console.error("[google disconnect] revoke failed", err);
  }
  await admin.from("calendar_connections").delete().eq("id", data.id);
  return done("unlinked");
}
