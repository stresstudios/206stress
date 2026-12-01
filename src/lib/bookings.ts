import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSessionEvent } from "./google/calendar";
import {
  notifyBookingConfirmed,
  notifyPaymentConflict,
  notifyPaymentReceipt,
  serviceLabel,
  syncBookingToBase,
  type BookingDetail,
} from "./lark/notify";
import type { Booking, CalendarConnection, Profile, Service } from "./types";

/** Minutes a slot is held while the customer completes checkout. */
export const HOLD_MINUTES = 15;

/** Loads bookings with the names needed for notifications and schedules. */
export async function loadBookingDetails(
  admin: SupabaseClient,
  bookings: Booking[],
): Promise<BookingDetail[]> {
  if (!bookings.length) return [];
  const ids = bookings.map((b) => b.id);

  const { data: staffRows, error: staffErr } = await admin
    .from("booking_staff")
    .select("booking_id, staff_id")
    .in("booking_id", ids);
  if (staffErr) throw new Error(staffErr.message);

  const profileIds = [
    ...new Set([...bookings.map((b) => b.customer_id), ...(staffRows ?? []).map((r) => r.staff_id)]),
  ];
  const [profilesRes, servicesRes, addonsRes] = await Promise.all([
    admin.from("profiles").select("id, full_name, email, phone").in("id", profileIds),
    admin.from("services").select("id, name").in("id", [...new Set(bookings.map((b) => b.service_id))]),
    admin.from("booking_addons").select("booking_id, name").in("booking_id", ids),
  ]);
  if (profilesRes.error) throw new Error(profilesRes.error.message);
  if (servicesRes.error) throw new Error(servicesRes.error.message);
  if (addonsRes.error) throw new Error(addonsRes.error.message);

  const profiles = new Map(
    (profilesRes.data as Pick<Profile, "id" | "full_name" | "email" | "phone">[]).map((p) => [p.id, p]),
  );
  const services = new Map((servicesRes.data as Pick<Service, "id" | "name">[]).map((s) => [s.id, s]));
  const nameOf = (id: string) => profiles.get(id)?.full_name || profiles.get(id)?.email || "Unknown";

  return bookings.map((booking) => ({
    booking,
    serviceName: services.get(booking.service_id)?.name ?? "Session",
    customerName: nameOf(booking.customer_id),
    customerEmail: profiles.get(booking.customer_id)?.email ?? null,
    customerPhone: profiles.get(booking.customer_id)?.phone ?? null,
    staffNames: (staffRows ?? []).filter((r) => r.booking_id === booking.id).map((r) => nameOf(r.staff_id)),
    addonNames: (addonsRes.data ?? [])
      .filter((r) => r.booking_id === booking.id)
      .map((r) => r.name as string),
  }));
}

export async function loadBookingDetail(admin: SupabaseClient, bookingId: string) {
  const { data, error } = await admin.from("bookings").select("*").eq("id", bookingId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return (await loadBookingDetails(admin, [data as Booking]))[0];
}

export type PaymentOutcome = "recorded" | "confirmed" | "already_confirmed" | "conflict";

/**
 * Everything that follows a verified payment: calendar events for the team,
 * Lark messages, and the tracking sheet. Each step is independent and
 * best-effort; a Lark outage must never undo a confirmed booking.
 */
export async function runPaymentSideEffects(
  admin: SupabaseClient,
  bookingId: string,
  outcome: PaymentOutcome,
  payment: { squarePaymentId: string; amountCents: number; currency: string; receiptUrl: string | null },
): Promise<void> {
  const detail = await loadBookingDetail(admin, bookingId);
  if (!detail) return;
  const tasks: Promise<unknown>[] = [];

  if (outcome === "conflict") {
    tasks.push(notifyPaymentConflict(detail, payment.squarePaymentId, payment.amountCents));
  } else {
    tasks.push(
      notifyPaymentReceipt(detail, {
        amount_cents: payment.amountCents,
        currency: payment.currency,
        receipt_url: payment.receiptUrl,
        square_payment_id: payment.squarePaymentId,
      }),
    );
  }

  if (outcome === "confirmed") {
    tasks.push(notifyBookingConfirmed(detail), addToStaffCalendars(admin, detail));
  }

  tasks.push(
    syncBookingToBase(detail).then(async (recordId) => {
      if (recordId && recordId !== detail.booking.lark_record_id) {
        await admin.from("bookings").update({ lark_record_id: recordId }).eq("id", bookingId);
      }
    }),
  );

  const results = await Promise.allSettled(tasks);
  for (const r of results) {
    if (r.status === "rejected") console.error("[booking side effect]", bookingId, r.reason);
  }
}

async function addToStaffCalendars(admin: SupabaseClient, detail: BookingDetail): Promise<void> {
  const { booking } = detail;
  const { starts_at: startsAt, ends_at: endsAt } = booking;
  if (!startsAt || !endsAt) return; // request-type booking: nothing to put on a calendar
  const { data: staff } = await admin
    .from("booking_staff")
    .select("staff_id")
    .eq("booking_id", booking.id);
  const staffIds = (staff ?? []).map((s) => s.staff_id as string);
  if (!staffIds.length) return;

  const { data: conns } = await admin
    .from("staff_calendar_connections")
    .select("*")
    .in("staff_id", staffIds)
    .eq("is_active", true);

  const results = await Promise.allSettled(
    ((conns ?? []) as CalendarConnection[]).map(async (conn) => {
      const eventId = await createSessionEvent(admin, conn, {
        bookingId: booking.id,
        staffId: conn.staff_id,
        summary: `${serviceLabel(detail)}: ${detail.customerName}`,
        description: [
          `Client: ${detail.customerName}${detail.customerEmail ? ` <${detail.customerEmail}>` : ""}`,
          detail.customerPhone ? `Phone: ${detail.customerPhone}` : null,
          booking.notes ? `Notes: ${booking.notes}` : null,
          `Booking ${booking.id}`,
        ]
          .filter(Boolean)
          .join("\n"),
        startsAt,
        endsAt,
      });
      await admin
        .from("booking_staff")
        .update({ google_event_id: eventId })
        .eq("booking_id", booking.id)
        .eq("staff_id", conn.staff_id);
    }),
  );
  for (const r of results) {
    if (r.status === "rejected") console.error("[calendar event]", booking.id, r.reason);
  }
}
