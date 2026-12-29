import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicEnv, serverEnv } from "../env";
import { serviceLabel, type BookingDetail } from "../booking-detail";
import { formatWhen } from "../time";
import { emailConfigured, sendEmail } from "./send";
import type { Email, EmailBooking } from "./templates";

export type CustomerEmailKind =
  | "files_ready"
  | "confirmed"
  | "receipt"
  | "quote"
  | "balance_request"
  | "reminder"
  | "cancelled";

export function toEmailBooking(d: BookingDetail): EmailBooking {
  const b = d.booking;
  return {
    customerName: d.customerName,
    service: serviceLabel(d) + (b.hours ? ` (${b.hours} hr)` : ""),
    when: b.starts_at ? formatWhen(b, publicEnv.studioTimezone) : null,
    totalCents: b.total_cents,
    paidCents: b.amount_paid_cents,
    currency: b.currency,
    quoteRequired: b.quote_required,
    payInPerson: b.pay_in_person,
    payUrl: `${serverEnv.appUrl}/pay/${b.id}`,
    bookingsUrl: `${serverEnv.appUrl}/dashboard`,
  };
}

/**
 * Emails the booking's customer, at most once per (kind, dedupeKey). The
 * send is claimed in `notification_log` first, so a retried webhook or a
 * second cron run cannot send it again; a failed send releases the claim.
 * Returns false when skipped (no address, not configured, already sent).
 */
export async function emailCustomer(
  admin: SupabaseClient,
  detail: BookingDetail,
  kind: CustomerEmailKind,
  build: (b: EmailBooking) => Email,
  dedupeKey = "",
): Promise<boolean> {
  const to = detail.customerEmail;
  if (!to || !emailConfigured()) return false;
  const bookingId = detail.booking.id;
  const key = { booking_id: bookingId, kind, dedupe_key: dedupeKey };

  const { data: claimed, error } = await admin
    .from("notification_log")
    .upsert(
      { ...key, recipient: to },
      { onConflict: "booking_id,kind,dedupe_key", ignoreDuplicates: true },
    )
    .select("kind");
  if (error) throw new Error(error.message);
  if (!claimed?.length) return false;

  try {
    return await sendEmail(
      to,
      build(toEmailBooking(detail)),
      `${bookingId}:${kind}:${dedupeKey}`,
    );
  } catch (err) {
    await admin
      .from("notification_log")
      .delete()
      .eq("booking_id", bookingId)
      .eq("kind", kind)
      .eq("dedupe_key", dedupeKey);
    throw err;
  }
}
