import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { freeStaffAt } from "@/lib/availability";
import { HOLD_MINUTES } from "@/lib/bookings";
import { CalendarUnavailableError } from "@/lib/google/calendar";
import { HOURS_SANITY_CAP } from "@/lib/pricing";
import { createAdminClient } from "@/lib/supabase/server";
import { amountRequiredCents, type Booking, type Service } from "@/lib/types";

const Body = z.object({
  serviceId: z.uuid(),
  paymentOption: z.enum(["deposit", "full"]),
  /** Required for calendar-booked services. */
  startsAt: z.iso.datetime().optional(),
  /** Required for services priced by the hour. */
  hours: z.number().int().min(1).max(HOURS_SANITY_CAP).optional(),
  /** Optional paid extras for this service (for example rush mix and master). */
  addonIds: z.array(z.uuid()).max(10).optional(),
  notes: z.string().trim().max(2000).optional(),
});

/** Request-type services have no slot, so the brief is all the team gets. */
const MIN_BRIEF_LENGTH = 10;

/**
 * POST /api/bookings
 *
 * Starts a booking for the signed-in user: a held calendar slot for session
 * services, or a project request for work that is arranged afterwards. Either
 * way it stays `pending_payment` until Square confirms payment by webhook.
 */
export async function POST(request: NextRequest) {
  const user = await requireRole();
  if (user instanceof NextResponse) return user;

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const { serviceId, startsAt, hours, paymentOption, notes, addonIds } = parsed.data;
  const admin = createAdminClient();

  const { data: serviceRow } = await admin
    .from("services")
    .select("*")
    .eq("id", serviceId)
    .eq("is_active", true)
    .maybeSingle();
  const service = serviceRow as Service | null;
  if (!service) {
    return NextResponse.json({ error: "service_not_found" }, { status: 404 });
  }

  // Team members free for the whole session; the database picks one of them.
  let freeStaff: string[] = [];
  if (service.scheduling === "slot") {
    if (!startsAt) return NextResponse.json({ error: "start_time_required" }, { status: 400 });
    // Re-check against live calendars: the slot list the browser saw may be
    // minutes old. This also rejects an out-of-range number of hours.
    try {
      freeStaff = await freeStaffAt(admin, serviceId, new Date(startsAt), hours);
      if (!freeStaff.length) {
        return NextResponse.json({ error: "slot_unavailable" }, { status: 409 });
      }
    } catch (err) {
      if (err instanceof CalendarUnavailableError) {
        return NextResponse.json({ error: "calendar_unavailable" }, { status: 503 });
      }
      throw err;
    }
  } else if ((notes?.length ?? 0) < MIN_BRIEF_LENGTH) {
    return NextResponse.json({ error: "details_required" }, { status: 400 });
  }

  // Prices are computed in the database from the service row. For slots it
  // assigns one of the free team members, guarded by an exclusion constraint,
  // so two customers racing for the same person and time cannot both win.
  const { data, error } = await admin.rpc("create_booking_hold", {
    p_customer: user.id,
    p_service: serviceId,
    p_option: paymentOption,
    p_starts_at: service.scheduling === "slot" ? startsAt : null,
    p_hours: service.pricing === "hourly" ? (hours ?? null) : null,
    p_notes: notes || null,
    p_hold_minutes: HOLD_MINUTES,
    p_addons: addonIds ?? [],
    p_staff: freeStaff,
  });
  if (error) {
    if (error.code === "23P01") {
      return NextResponse.json({ error: "slot_unavailable" }, { status: 409 });
    }
    if (["invalid_hours", "invalid_addons", "too_soon"].includes(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("[bookings] create_booking_hold failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  const booking = data as Booking;
  return NextResponse.json(
    {
      id: booking.id,
      status: booking.status,
      startsAt: booking.starts_at,
      endsAt: booking.ends_at,
      totalCents: booking.total_cents,
      amountDueCents: amountRequiredCents(booking),
      quoteRequired: booking.quote_required,
      currency: booking.currency,
      holdExpiresAt: booking.hold_expires_at,
    },
    { status: 201 },
  );
}
