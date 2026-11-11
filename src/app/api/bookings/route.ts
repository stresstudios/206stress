import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { isSlotAvailable } from "@/lib/availability";
import { HOLD_MINUTES } from "@/lib/bookings";
import { CalendarUnavailableError } from "@/lib/google/calendar";
import { createAdminClient } from "@/lib/supabase/server";
import { amountRequiredCents, type Booking } from "@/lib/types";

const Body = z.object({
  serviceId: z.uuid(),
  startsAt: z.iso.datetime(),
  paymentOption: z.enum(["deposit", "full"]),
  notes: z.string().trim().max(1000).optional(),
});

/**
 * POST /api/bookings
 *
 * Places a short hold on a slot for the signed-in user. The booking stays
 * `pending_payment` until Square confirms payment by webhook.
 */
export async function POST(request: NextRequest) {
  const user = await requireRole();
  if (user instanceof NextResponse) return user;

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const { serviceId, startsAt, paymentOption, notes } = parsed.data;
  const admin = createAdminClient();

  // Re-check against live calendars: the slot list the browser saw may be
  // minutes old.
  try {
    if (!(await isSlotAvailable(admin, serviceId, new Date(startsAt)))) {
      return NextResponse.json({ error: "slot_unavailable" }, { status: 409 });
    }
  } catch (err) {
    if (err instanceof CalendarUnavailableError) {
      return NextResponse.json({ error: "calendar_unavailable" }, { status: 503 });
    }
    throw err;
  }

  // The insert is atomic and guarded by an exclusion constraint, so two
  // customers racing for the same slot cannot both win.
  const { data, error } = await admin.rpc("create_booking_hold", {
    p_customer: user.id,
    p_service: serviceId,
    p_starts_at: startsAt,
    p_option: paymentOption,
    p_notes: notes || null,
    p_hold_minutes: HOLD_MINUTES,
  });
  if (error) {
    if (error.code === "23P01") {
      return NextResponse.json({ error: "slot_unavailable" }, { status: 409 });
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
      currency: booking.currency,
      holdExpiresAt: booking.hold_expires_at,
    },
    { status: 201 },
  );
}
