import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createOrder, createPayment, mapSquareStatus, SquareError } from "@/lib/square";
import { loadBookingDetail } from "@/lib/bookings";
import { orderLine } from "@/lib/order-line";
import { createAdminClient } from "@/lib/supabase/server";
import { amountRequiredCents, balanceDueCents, canPayBalance, type Booking } from "@/lib/types";

const Body = z.object({
  bookingId: z.uuid(),
  sourceId: z.string().min(1).max(512),
  verificationToken: z.string().max(512).optional(),
  /**
   * Balance payments only: the amount the customer was shown. If staff
   * recorded a payment in the meantime, the charge is refused rather than
   * taking a different amount from what the button said.
   */
  expectedAmountCents: z.number().int().positive().optional(),
});

/** A card payment younger than this, still waiting on its webhook, blocks a second charge. */
const PENDING_GRACE_MS = 10 * 60_000;

/**
 * POST /api/payments
 *
 * Charges the card token from the Web Payments SDK. The amount comes from
 * the booking row, never from the request. Two cases:
 *
 *   checkout  a held booking: charge the deposit or the full price.
 *   balance   a confirmed booking: charge whatever is left to pay.
 *
 * A successful charge changes nothing here. The booking is confirmed, and
 * the amount paid updated, only when Square's signed webhook arrives, so the
 * browser cannot fake its way to a confirmed session or a paid balance.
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

  const isBalance = booking.status === "confirmed" || booking.status === "completed";
  let amountCents: number;

  if (isBalance) {
    amountCents = balanceDueCents(booking);
    if (!canPayBalance(booking)) {
      return NextResponse.json({ error: "nothing_due" }, { status: 409 });
    }
    if (parsed.data.expectedAmountCents !== undefined && parsed.data.expectedAmountCents !== amountCents) {
      return NextResponse.json({ error: "amount_changed", amountCents }, { status: 409 });
    }
    // amount_paid_cents only moves when the webhook lands, so a second tab
    // could otherwise charge the same balance twice.
    const { count, error: pendingErr } = await admin
      .from("payments")
      .select("id", { count: "exact", head: true })
      .eq("booking_id", booking.id)
      .eq("status", "pending")
      .gte("created_at", new Date(Date.now() - PENDING_GRACE_MS).toISOString());
    if (pendingErr) {
      console.error("[payments] pending check failed", pendingErr);
      return NextResponse.json({ error: "internal_error" }, { status: 500 });
    }
    if (count) {
      return NextResponse.json({ error: "payment_in_progress" }, { status: 409 });
    }
  } else {
    amountCents = amountRequiredCents(booking) - booking.amount_paid_cents;
    const holdLive = booking.hold_expires_at && Date.parse(booking.hold_expires_at) > Date.now();
    if (booking.status !== "pending_payment" || !holdLive || amountCents <= 0) {
      return NextResponse.json({ error: "booking_not_payable", status: booking.status }, { status: 409 });
    }

    // Keep the slot while the charge and its webhook are in flight. The
    // status guard makes this a no-op if the hold was expired a moment ago.
    const { data: extended } = await admin
      .from("bookings")
      .update({ hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString() })
      .eq("id", booking.id)
      .eq("status", "pending_payment")
      .select("id");
    if (!extended?.length) {
      return NextResponse.json({ error: "booking_not_payable" }, { status: 409 });
    }
  }

  // Name what's being paid for on Square's receipt. If the order can't be
  // made, take the payment anyway: it then shows as "Custom Amount".
  let orderId: string | undefined;
  try {
    const detail = await loadBookingDetail(admin, booking.id);
    if (detail) {
      orderId = await createOrder({
        bookingId: booking.id,
        sourceId,
        amountCents,
        currency: booking.currency,
        line: orderLine(detail, amountCents, isBalance),
      });
    }
  } catch (err) {
    console.error("[payments] order not created; charging without it", err);
  }

  try {
    const payment = await createPayment({
      orderId,
      sourceId,
      verificationToken,
      amountCents,
      currency: booking.currency,
      bookingId: booking.id,
      buyerEmail: user.email,
      note: `Stress Studios ${isBalance ? "balance" : "booking"} ${booking.id}`,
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
      // Card declines and similar: safe to show, and the hold (or the
      // balance) stays so the customer can try another card.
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
