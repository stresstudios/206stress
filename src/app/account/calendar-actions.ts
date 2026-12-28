"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { getSessionUser, isStaff } from "@/lib/auth";
import { calendarAnchor, safeReturnPath } from "@/lib/google/return-path";
import { createAdminClient } from "@/lib/supabase/server";

const Form = z.object({
  connectionId: z.uuid(),
  return: z.string().optional(),
});

/**
 * Saves the switches on one of the caller's own connected calendars:
 * whether it gets their sessions, and (staff only) whether its busy times
 * block bookings.
 */
export async function updateCalendarSettings(formData: FormData) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/account");
  const parsed = Form.safeParse(Object.fromEntries(formData));
  const ret = safeReturnPath(parsed.success ? parsed.data.return : null);
  const done = (status: string) => redirect(`${ret}?calendar=${status}${calendarAnchor(ret)}`);
  if (!parsed.success) done("error");

  const admin = createAdminClient();
  const { data: conn } = await admin
    .from("calendar_connections")
    .select("id, can_check")
    .eq("id", parsed.data!.connectionId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!conn) done("error");

  const wantsCheck = formData.get("checkConflicts") === "on";
  const { error } = await admin
    .from("calendar_connections")
    .update({
      add_sessions: formData.get("addSessions") === "on",
      // Only staff calendars with free/busy access can block bookings.
      check_conflicts: wantsCheck && isStaff(user) && !!conn!.can_check,
    })
    .eq("id", conn!.id);
  done(error ? "error" : "saved");
}
