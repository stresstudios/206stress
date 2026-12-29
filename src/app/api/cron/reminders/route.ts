import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { publicEnv, serverEnv } from "@/lib/env";
import { cleanUpDeliveries } from "@/lib/deliveries";
import { emailCustomer } from "@/lib/email/customer";
import { sessionReminderEmail } from "@/lib/email/templates";
import { postScheduleReminder } from "@/lib/team-alerts";
import { longDate, sessionsOn } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/server";
import { addDays, dateInTz } from "@/lib/time";

/**
 * GET /api/cron/reminders[?day=today]
 *
 * Daily job (see vercel.json). Posts the next day's sessions to the team's
 * Lark schedule channel, emails each of those clients a reminder,
 * releases checkout holds that were abandoned, and clears delivered files
 * clients have downloaded (see src/lib/deliveries.ts).
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(request: NextRequest) {
  const auth = request.headers.get("authorization") ?? "";
  if (!safeEqual(auth, `Bearer ${serverEnv.cronSecret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: expired, error } = await admin.rpc("expire_stale_holds");
  if (error) console.error("[cron] expire_stale_holds failed", error);

  const today = dateInTz(new Date(), publicEnv.studioTimezone);
  const isToday = request.nextUrl.searchParams.get("day") === "today";
  const date = isToday ? today : addDays(today, 1);

  const sessions = await sessionsOn(admin, date);
  const posted = await postScheduleReminder(
    `${isToday ? "Today" : "Tomorrow"}: ${longDate(date)}`,
    sessions,
  );

  // Reminders go out once per booking, whichever run reaches them first.
  const emails = await Promise.allSettled(
    sessions.map((d) =>
      emailCustomer(admin, d, "reminder", sessionReminderEmail),
    ),
  );
  for (const r of emails) {
    if (r.status === "rejected")
      console.error("[cron] reminder email failed", r.reason);
  }
  const reminded = emails.filter(
    (r) => r.status === "fulfilled" && r.value,
  ).length;

  // Clears delivered files the client has downloaded, and expired ones.
  const files = await cleanUpDeliveries(admin).catch((err) => {
    console.error("[cron] delivery cleanup failed", err);
    return null;
  });

  return NextResponse.json({
    files,
    date,
    sessions: sessions.length,
    posted,
    reminded,
    expiredHolds: expired ?? 0,
  });
}
