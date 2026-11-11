import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isStaff, requireRole } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import type { Booking } from "@/lib/types";

/** GET /api/bookings/:id — polled by checkout until the webhook confirms. */
export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireRole();
  if (user instanceof NextResponse) return user;

  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const { data } = await createAdminClient().from("bookings").select("*").eq("id", id).maybeSingle();
  const booking = data as Booking | null;
  // Same response for "missing" and "not yours", so ids cannot be probed.
  if (!booking || (booking.customer_id !== user.id && !isStaff(user))) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  return NextResponse.json(
    {
      id: booking.id,
      status: booking.status,
      startsAt: booking.starts_at,
      endsAt: booking.ends_at,
      totalCents: booking.total_cents,
      amountPaidCents: booking.amount_paid_cents,
      currency: booking.currency,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
