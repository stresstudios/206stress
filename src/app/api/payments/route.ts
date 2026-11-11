import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createPayment, mapSquareStatus, SquareError } from "@/lib/square";
import { createAdminClient } from "@/lib/supabase/server";
import { amountRequiredCents, type Booking } from "@/lib/types";

const Body = z.object({
  bookingId: z.uuid(),
  sourceId: z.string().min(1).max(512),
  verificationToken: z.string().max(512).optional(),
});

/**
 * POST /api/payments
 *
 * Charges the card token from the Web Payments SDK. The amount comes from
 * the booking row, never from the request. A successful charge does NOT
 * confirm the booking here: that happens only when Square's signed webhook
 * arrives, so the browser cannot fake its way to a confirmed session.
 */
export async function POST(request: NextRequest) {
  const user = await requireRole();
  if (user instanceof NextResponse) return user;

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const { bookingId, sourceId, verificationToken } = parsed.data;
  const admin = createAdminClient();

  const { data } = await admin.from("bookings").select("*").eq("id", bookingId).maybeSingle();
  const booking = data as Booking | null;
  if (!booking || booking.customer_id !== user.id) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const amountCents = amountRequiredCents(booking) - booking.amount_paid_cents;
  const holdLive = booking.hold_expires_at && Date.parse(booking.hold_expires_at) > Date.now();
  if (booking.status !== "pending_payment" || !holdLive || amountCents <= 0) {
    return NextResponse.json({ error: "booking_not_payable", status: booking.status }, { status: 409 });
  }

  // Keep the slot while the charge and its webhook are in flight. The status
  // guard makes this a no-op if the hold was expired a moment ago.
  const { data: extended } = await admin
    .from("bookings")
    .update({ hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString() })
    .eq("id", booking.id)
    .eq("status", "pending_payment")
    .select("id");
  if (!extended?.length) {
    return NextResponse.json({ error: "booking_not_payable" }, { status: 409 });
  }

  try {
    const payment = await createPayment({
      sourceId,
      verificationToken,
      amountCents,
      currency: booking.currency,
      bookingId: booking.id,
      buyerEmail: user.email,
      note: `Stress Studios booking ${booking.id}`,
    });

    // Record the attempt as pending whatever Square said; the webhook owns
    // the transition to completed. Ignore the row if the webhook got here
    // first.
    await admin.from("payments").upsert(
      {
        booking_id: booking.id,
        square_payment_id: payment.id,
        square_order_id: payment.order_id ?? null,
        amount_cents: payment.amount_money.amount,
        currency: payment.amount_money.currency,
        status: "pending",
        receipt_url: payment.receipt_url ?? null,
      },
      { onConflict: "square_payment_id", ignoreDuplicates: true },
    );

    return NextResponse.json({ paymentStatus: mapSquareStatus(payment.status) });
  } catch (err) {
    if (err instanceof SquareError) {
      // Card declines and similar: safe to show, and the hold stays so the
      // customer can try another card.
      const declined = err.status >= 400 && err.status < 500;
      return NextResponse.json(
        { error: declined ? "payment_declined" : "payment_provider_error", code: err.code },
        { status: declined ? 402 : 502 },
      );
    }
    console.error("[payments]", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
