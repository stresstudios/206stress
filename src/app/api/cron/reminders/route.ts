import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { publicEnv, serverEnv } from "@/lib/env";
import { postScheduleReminder } from "@/lib/lark/notify";
import { longDate, sessionsOn } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/server";
import { addDays, dateInTz } from "@/lib/time";

/**
 * GET /api/cron/reminders[?day=today]
 *
 * Daily job (see vercel.json). Posts the next day's sessions to the team's
 * Lark schedule channel and releases checkout holds that were abandoned.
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

  return NextResponse.json({ date, sessions: sessions.length, posted, expiredHolds: expired ?? 0 });
}
