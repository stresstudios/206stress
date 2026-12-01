import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getAvailability, MAX_ADVANCE_DAYS } from "@/lib/availability";
import { publicEnv } from "@/lib/env";
import { CalendarUnavailableError } from "@/lib/google/calendar";
import { HOURS_SANITY_CAP } from "@/lib/pricing";
import { createAdminClient } from "@/lib/supabase/server";
import { addDays, dateInTz, isIsoDate } from "@/lib/time";

const Query = z.object({
  serviceId: z.uuid(),
  date: z.string().refine(isIsoDate, "Expected YYYY-MM-DD"),
  // Session length, for services priced by the hour.
  hours: z.coerce.number().int().min(1).max(HOURS_SANITY_CAP).optional(),
});

/**
 * GET /api/availability?serviceId=…&date=YYYY-MM-DD[&hours=N]
 *
 * Public. Returns only open start/end times: no staff names, no event
 * details, nothing about why a time is unavailable.
 */
export async function GET(request: NextRequest) {
  const parsed = Query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_query" }, { status: 400 });
  }
  const { serviceId, date, hours } = parsed.data;

  const today = dateInTz(new Date(), publicEnv.studioTimezone);
  if (date < today || date > addDays(today, MAX_ADVANCE_DAYS)) {
    return NextResponse.json({ date, timeZone: publicEnv.studioTimezone, slots: [] });
  }

  try {
    const result = await getAvailability(createAdminClient(), serviceId, date, hours);
    if (result.reason === "service_not_found") {
      return NextResponse.json({ error: "service_not_found" }, { status: 404 });
    }
    if (result.reason === "not_schedulable" || result.reason === "invalid_hours") {
      return NextResponse.json({ error: result.reason }, { status: 400 });
    }
    if (result.reason) {
      // Misconfiguration the customer cannot fix; surface it in server logs.
      console.warn(`[availability] ${serviceId} ${date}: ${result.reason}`);
    }
    return NextResponse.json(
      { date: result.date, timeZone: result.timeZone, slots: result.slots },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof CalendarUnavailableError) {
      console.error(`[availability] calendar unavailable for staff ${err.staffId}: ${err.message}`);
      return NextResponse.json({ error: "calendar_unavailable" }, { status: 503 });
    }
    console.error("[availability]", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
