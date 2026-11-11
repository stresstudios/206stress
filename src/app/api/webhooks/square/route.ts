import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { runPaymentSideEffects, type PaymentOutcome } from "@/lib/bookings";
import { serverEnv } from "@/lib/env";
import { mapSquareStatus, verifySquareSignature, type SquarePayment } from "@/lib/square";
import { createAdminClient } from "@/lib/supabase/server";

interface SquareEvent {
  event_id?: string;
  type?: string;
  data?: { object?: { payment?: SquarePayment } };
}

/**
 * POST /api/webhooks/square
 *
 * The only place a booking becomes confirmed. Subscribe this URL to
 * `payment.created` and `payment.updated` in the Square Developer Dashboard.
 *
 * Square retries on any non-2xx, so: reject bad signatures, acknowledge
 * everything we do not care about, and return 500 only when our own write
 * failed and a retry would help.
 */
export async function POST(request: NextRequest) {
  // The signature covers the raw bytes, so read text before parsing.
  const rawBody = await request.text();
  const valid = verifySquareSignature(
    rawBody,
    request.headers.get("x-square-hmacsha256-signature"),
    serverEnv.squareWebhookSignatureKey,
    serverEnv.squareWebhookUrl,
  );
  if (!valid) {
    return NextResponse.json({ error: "invalid_signature" }, { status: 401 });
  }

  let event: SquareEvent;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const payment = event.data?.object?.payment;
  const isPaymentEvent = event.type === "payment.created" || event.type === "payment.updated";
  // Payments taken elsewhere on the same Square account (the POS, invoices)
  // have no booking reference and are not ours to handle.
  if (!event.event_id || !isPaymentEvent || !payment || !z.uuid().safeParse(payment.reference_id).success) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const admin = createAdminClient();

  // Idempotency: Square delivers at least once.
  const { error: seenErr } = await admin
    .from("webhook_events")
    .insert({ provider: "square", event_id: event.event_id, event_type: event.type });
  if (seenErr) {
    if (seenErr.code === "23505") return NextResponse.json({ ok: true, duplicate: true });
    console.error("[square webhook] ledger insert failed", seenErr);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  const status = mapSquareStatus(payment.status);
  const { data: outcome, error } = await admin.rpc("record_square_payment", {
    p_booking: payment.reference_id,
    p_square_payment_id: payment.id,
    p_status: status,
    p_amount_cents: payment.amount_money.amount,
    p_currency: payment.amount_money.currency,
    p_order_id: payment.order_id ?? null,
    p_receipt_url: payment.receipt_url ?? null,
    p_raw: payment,
  });
  if (error) {
    // Forget the event so Square's retry is processed rather than skipped.
    await admin.from("webhook_events").delete().eq("provider", "square").eq("event_id", event.event_id);
    console.error("[square webhook] record_square_payment failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  const notifiable: PaymentOutcome[] = ["recorded", "confirmed", "already_confirmed", "conflict"];
  if (status === "completed" && notifiable.includes(outcome as PaymentOutcome)) {
    // Calendar and Lark work runs after the response so Square gets its
    // acknowledgement quickly.
    after(() =>
      runPaymentSideEffects(admin, payment.reference_id!, outcome as PaymentOutcome, {
        squarePaymentId: payment.id,
        amountCents: payment.amount_money.amount,
        currency: payment.amount_money.currency,
        receiptUrl: payment.receipt_url ?? null,
      }).catch((err) => console.error("[square webhook] side effects failed", err)),
    );
  }

  return NextResponse.json({ ok: true, outcome });
}
