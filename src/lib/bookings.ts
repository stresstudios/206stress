import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { emailCustomer } from "./email/customer";
import { serverEnv, studioAddress } from "./env";
import {
  balanceRequestEmail,
  bookingCancelledEmail,
  bookingConfirmedEmail,
  paymentReceiptEmail,
  quoteReadyEmail,
} from "./email/templates";
import {
  createSessionEvent,
  deleteSessionEvent,
  type SessionEvent,
} from "./google/calendar";
import { serviceLabel, type BookingDetail } from "./booking-detail";
import { syncBookingToBase } from "./lark/notify";
import {
  notifyBookingCancelled,
  notifyBookingConfirmed,
  notifyPaymentConflict,
  notifyPaymentReceipt,
  notifyPaidInPerson,
  notifyPaymentVoided,
  notifyPriceChanged,
  notifyQuoteSet,
  notifyRequestClaim,
  notifySessionOffered,
  notifySessionTaken,
} from "./team-alerts";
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
    .select("booking_id, staff_id, offered_at")
    .in("booking_id", ids);
  if (staffErr) throw new Error(staffErr.message);

  const profileIds = [
    ...new Set([
      ...bookings.map((b) => b.customer_id),
      ...bookings.flatMap((b) => (b.claimed_by ? [b.claimed_by] : [])),
      ...(staffRows ?? []).map((r) => r.staff_id),
    ]),
  ];
  const [profilesRes, servicesRes, addonsRes] = await Promise.all([
    admin
      .from("profiles")
      .select("id, full_name, email, phone, promo_opt_out")
      .in("id", profileIds),
    admin
      .from("services")
      .select("id, name")
      .in("id", [...new Set(bookings.map((b) => b.service_id))]),
    admin
      .from("booking_addons")
      .select("booking_id, name")
      .in("booking_id", ids),
  ]);
  if (profilesRes.error) throw new Error(profilesRes.error.message);
  if (servicesRes.error) throw new Error(servicesRes.error.message);
  if (addonsRes.error) throw new Error(addonsRes.error.message);

  const profiles = new Map(
    (
      profilesRes.data as (Pick<
        Profile,
        "id" | "full_name" | "email" | "phone"
      > & { promo_opt_out: boolean })[]
    ).map((p) => [p.id, p]),
  );
  const services = new Map(
    (servicesRes.data as Pick<Service, "id" | "name">[]).map((s) => [s.id, s]),
  );
  const nameOf = (id: string) =>
    profiles.get(id)?.full_name || profiles.get(id)?.email || "Unknown";

  return bookings.map((booking) => {
    const rows = (staffRows ?? []).filter((r) => r.booking_id === booking.id);
    // Requests have no session rows; whoever claimed the work runs it.
    const staffIds = booking.claimed_by
      ? [booking.claimed_by]
      : rows.map((r) => r.staff_id as string);
    return {
      booking,
      serviceName: services.get(booking.service_id)?.name ?? "Session",
      customerName: nameOf(booking.customer_id),
      customerEmail: profiles.get(booking.customer_id)?.email ?? null,
      customerPhone: profiles.get(booking.customer_id)?.phone ?? null,
      customerNoPromo: Boolean(
        profiles.get(booking.customer_id)?.promo_opt_out,
      ),
      staffIds,
      staffNames: staffIds.map(nameOf),
      offered: rows.some((r) => r.offered_at),
      addonNames: (addonsRes.data ?? [])
        .filter((r) => r.booking_id === booking.id)
        .map((r) => r.name as string),
    };
  });
}

export async function loadBookingDetail(
  admin: SupabaseClient,
  bookingId: string,
) {
  const { data, error } = await admin
    .from("bookings")
    .select("*")
    .eq("id", bookingId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return (await loadBookingDetails(admin, [data as Booking]))[0];
}

export type PaymentOutcome =
  "recorded" | "confirmed" | "already_confirmed" | "conflict";

/**
 * Everything that follows a verified payment: calendar events for the team,
 * Lark messages, and the tracking sheet. Each step is independent and
 * best-effort; a Discord or Lark outage must never undo a confirmed booking.
 */
export async function runPaymentSideEffects(
  admin: SupabaseClient,
  bookingId: string,
  outcome: PaymentOutcome,
  payment: {
    squarePaymentId: string;
    amountCents: number;
    currency: string;
    receiptUrl: string | null;
  },
): Promise<void> {
  const detail = await loadBookingDetail(admin, bookingId);
  if (!detail) return;
  const tasks: Promise<unknown>[] = [];

  if (outcome === "conflict") {
    tasks.push(
      notifyPaymentConflict(
        detail,
        payment.squarePaymentId,
        payment.amountCents,
      ),
    );
  } else {
    tasks.push(
      notifyPaymentReceipt(
        detail,
        {
          amountCents: payment.amountCents,
          currency: payment.currency,
          receiptUrl: payment.receiptUrl,
          source: `Card online (Square payment ${payment.squarePaymentId})`,
        },
        // Already confirmed before this payment: it paid off the balance.
        outcome === "already_confirmed",
      ),
    );
  }

  if (outcome === "confirmed") {
    tasks.push(
      notifyBookingConfirmed(detail),
      addToCalendars(admin, detail),
      // Square emails its own card receipt; this is the booking confirmation.
      emailCustomer(admin, detail, "confirmed", bookingConfirmedEmail),
    );
  } else if (outcome === "already_confirmed") {
    tasks.push(
      emailCustomer(
        admin,
        detail,
        "receipt",
        (b) =>
          paymentReceiptEmail(
            b,
            payment.amountCents,
            "card, online",
            payment.receiptUrl,
          ),
        payment.squarePaymentId,
      ),
    );
  }

  if (outcome === "confirmed" || outcome === "already_confirmed") {
    // Paying off the balance unlocks any final files waiting for it.
    tasks.push(filesReadyCheck(admin, bookingId));
  }
  tasks.push(syncToBase(admin, detail));
  await settle(bookingId, tasks);
}

/** Loaded lazily: deliveries imports this module. */
const filesReadyCheck = (admin: SupabaseClient, bookingId: string) =>
  import("./deliveries").then((m) => m.notifyIfFilesReady(admin, bookingId));

/**
 * After an admin adds a cash booking: the team alert, calendar events, the
 * client's confirmation email (unless turned off) and the tracking sheet.
 * Reminders come from the daily job like any other session.
 */
export async function runManualBookingSideEffects(
  admin: SupabaseClient,
  bookingId: string,
  emailClient: boolean,
): Promise<void> {
  const detail = await loadBookingDetail(admin, bookingId);
  if (!detail) return;
  await settle(bookingId, [
    notifyBookingConfirmed(detail),
    addToCalendars(admin, detail),
    ...(emailClient
      ? [emailCustomer(admin, detail, "confirmed", bookingConfirmedEmail)]
      : []),
    syncToBase(admin, detail),
  ]);
}

function syncToBase(
  admin: SupabaseClient,
  detail: BookingDetail,
): Promise<void> {
  return syncBookingToBase(detail).then(async (recordId) => {
    if (recordId && recordId !== detail.booking.lark_record_id) {
      await admin
        .from("bookings")
        .update({ lark_record_id: recordId })
        .eq("id", detail.booking.id);
    }
  });
}

async function settle(
  bookingId: string,
  tasks: Promise<unknown>[],
): Promise<void> {
  const results = await Promise.allSettled(tasks);
  for (const r of results) {
    if (r.status === "rejected")
      console.error("[booking side effect]", bookingId, r.reason);
  }
}

export type StaffChange =
  | {
      kind: "payment";
      paymentId: string;
      amountCents: number;
      method: string;
      note: string | null;
      by: string;
    }
  | { kind: "voided"; amountCents: number; by: string }
  | {
      kind: "paid_in_person";
      paymentId: string | null;
      amountCents: number;
      method: string;
      by: string;
      completed: boolean;
    }
  | { kind: "quote"; by: string }
  | { kind: "price"; previousBalanceCents: number; by: string }
  | { kind: "offered"; by: string }
  | { kind: "taken"; fromStaffId: string; fromName: string; by: string }
  | { kind: "claimed"; by: string }
  | { kind: "released"; by: string };

/**
 * Alerts, calendar moves and the tracking-sheet update after staff change a
 * booking from the portal. Best-effort, like the webhook side effects.
 */
export async function runStaffChangeSideEffects(
  admin: SupabaseClient,
  bookingId: string,
  change: StaffChange,
): Promise<void> {
  const detail = await loadBookingDetail(admin, bookingId);
  if (!detail) return;
  const tasks: Promise<unknown>[] = [];
  switch (change.kind) {
    case "payment":
      tasks.push(
        notifyPaymentReceipt(
          detail,
          {
            amountCents: change.amountCents,
            currency: detail.booking.currency,
            receiptUrl: null,
            source: `${change.method}, marked paid by ${change.by}`,
            note: change.note,
          },
          true,
        ),
        emailCustomer(
          admin,
          detail,
          "receipt",
          (b) =>
            paymentReceiptEmail(
              b,
              change.amountCents,
              change.method.toLowerCase(),
              null,
            ),
          change.paymentId,
        ),
        syncToBase(admin, detail),
      );
      break;
    case "paid_in_person":
      tasks.push(
        notifyPaidInPerson(
          detail,
          change.amountCents,
          change.method,
          change.by,
          change.completed,
        ),
        syncToBase(admin, detail),
      );
      if (change.paymentId) {
        const paymentId = change.paymentId;
        tasks.push(
          emailCustomer(
            admin,
            detail,
            "receipt",
            (b) =>
              paymentReceiptEmail(
                b,
                change.amountCents,
                change.method.toLowerCase(),
                null,
              ),
            paymentId,
          ),
        );
      }
      break;
    case "voided":
      tasks.push(
        notifyPaymentVoided(detail, change.amountCents, change.by),
        syncToBase(admin, detail),
      );
      break;
    case "quote":
      tasks.push(
        notifyQuoteSet(detail, change.by),
        emailCustomer(admin, detail, "quote", quoteReadyEmail),
        syncToBase(admin, detail),
      );
      break;
    case "price":
      tasks.push(
        notifyPriceChanged(detail, change.previousBalanceCents, change.by),
        syncToBase(admin, detail),
      );
      break;
    case "offered":
      tasks.push(notifySessionOffered(detail, change.by));
      break;
    case "taken":
      tasks.push(
        moveStaffCalendar(admin, detail, change.fromStaffId),
        notifySessionTaken(detail, change.fromName, change.by),
        syncToBase(admin, detail),
      );
      break;
    case "claimed":
    case "released":
      tasks.push(
        notifyRequestClaim(detail, change.by, change.kind === "released"),
        syncToBase(admin, detail),
      );
      break;
  }
  // A payment, quote or balance change may have just paid the booking off.
  if (
    change.kind === "payment" ||
    change.kind === "paid_in_person" ||
    change.kind === "quote" ||
    change.kind === "price"
  ) {
    tasks.push(filesReadyCheck(admin, bookingId));
  }
  await settle(bookingId, tasks);
}

function sessionEvent(
  detail: BookingDetail,
  forStaff: boolean,
): SessionEvent | null {
  const { booking } = detail;
  if (!booking.starts_at || !booking.ends_at) return null; // request-type booking: no time slot
  const base = {
    bookingId: booking.id,
    startsAt: booking.starts_at,
    endsAt: booking.ends_at,
  };
  if (forStaff) {
    return {
      ...base,
      summary: `${serviceLabel(detail)}: ${detail.customerName}`,
      description: [
        `Client: ${detail.customerName}${detail.customerEmail ? ` <${detail.customerEmail}>` : ""}`,
        detail.customerPhone ? `Phone: ${detail.customerPhone}` : null,
        booking.notes ? `Notes: ${booking.notes}` : null,
        `Booking ${booking.id}`,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }
  return {
    ...base,
    summary: `${serviceLabel(detail)} at Stress Studios`,
    location: studioAddress(),
    description: [
      `Your ${serviceLabel(detail)} session at Stress Studios.`,
      `Booking details: ${serverEnv.appUrl}/dashboard`,
    ].join("\n"),
  };
}

/**
 * Adds a confirmed session to every connected calendar that wants sessions:
 * the staff running it, and the client who booked it. Best-effort; a failed
 * calendar never blocks the booking.
 */
async function addToCalendars(
  admin: SupabaseClient,
  detail: BookingDetail,
): Promise<void> {
  const { booking } = detail;
  if (!booking.starts_at || !booking.ends_at) return;
  const { data: staff } = await admin
    .from("booking_staff")
    .select("staff_id")
    .eq("booking_id", booking.id);
  const staffIds = new Set((staff ?? []).map((s) => s.staff_id as string));
  const owners = [...staffIds, booking.customer_id].filter(Boolean) as string[];

  const { data: conns } = await admin
    .from("calendar_connections")
    .select("*")
    .in("user_id", owners)
    .eq("add_sessions", true)
    .eq("is_active", true);

  const results = await Promise.allSettled(
    ((conns ?? []) as CalendarConnection[]).map(async (conn) => {
      const isStaff = staffIds.has(conn.user_id);
      const ev = sessionEvent(detail, isStaff);
      if (!ev) return;
      const eventId = await createSessionEvent(admin, conn, ev);
      if (isStaff) {
        await admin
          .from("booking_staff")
          .update({ google_event_id: eventId })
          .eq("booking_id", booking.id)
          .eq("staff_id", conn.user_id);
      }
    }),
  );
  for (const r of results) {
    if (r.status === "rejected")
      console.error("[calendar event]", booking.id, r.reason);
  }
}

/**
 * After a session changes hands: off the previous person's calendars and onto
 * the new person's. The client's calendar is left alone.
 */
async function moveStaffCalendar(
  admin: SupabaseClient,
  detail: BookingDetail,
  fromStaffId: string,
): Promise<void> {
  const { booking } = detail;
  const ev = sessionEvent(detail, true);
  if (!ev) return;
  const { data: conns } = await admin
    .from("calendar_connections")
    .select("*")
    .in("user_id", [fromStaffId, ...detail.staffIds])
    .eq("is_active", true);
  const results = await Promise.allSettled(
    ((conns ?? []) as CalendarConnection[]).map(async (conn) => {
      if (conn.user_id === fromStaffId)
        return deleteSessionEvent(admin, conn, booking.id);
      if (!conn.add_sessions) return;
      const eventId = await createSessionEvent(admin, conn, ev);
      await admin
        .from("booking_staff")
        .update({ google_event_id: eventId })
        .eq("booking_id", booking.id)
        .eq("staff_id", conn.user_id);
    }),
  );
  for (const r of results) {
    if (r.status === "rejected")
      console.error("[calendar move]", booking.id, r.reason);
  }
}

/**
 * Takes a session off every connected calendar it was added to: the staff
 * assigned to it and the client. Best-effort, like adding it.
 */
export async function removeFromCalendars(
  admin: SupabaseClient,
  booking: Booking,
): Promise<void> {
  if (!booking.starts_at) return;
  const { data: staff } = await admin
    .from("booking_staff")
    .select("staff_id")
    .eq("booking_id", booking.id);
  const owners = [
    ...(staff ?? []).map((s) => s.staff_id as string),
    booking.customer_id,
  ];
  const { data: conns } = await admin
    .from("calendar_connections")
    .select("*")
    .in("user_id", owners)
    .eq("is_active", true);
  const results = await Promise.allSettled(
    ((conns ?? []) as CalendarConnection[]).map((conn) =>
      deleteSessionEvent(admin, conn, booking.id),
    ),
  );
  for (const r of results) {
    if (r.status === "rejected")
      console.error("[calendar remove]", booking.id, r.reason);
  }
}

/**
 * After staff cancel a booking: off the calendars, an alert to the team, and
 * (if asked) an email to the client. Best-effort; the cancellation stands.
 */
export async function runCancellationSideEffects(
  admin: SupabaseClient,
  bookingId: string,
  change: { by: string; reason: string | null; emailClient: boolean },
): Promise<void> {
  const detail = await loadBookingDetail(admin, bookingId);
  if (!detail) return;
  await settle(bookingId, [
    removeFromCalendars(admin, detail.booking),
    notifyBookingCancelled(detail, change.by, change.reason),
    syncToBase(admin, detail),
    ...(change.emailClient
      ? [
          emailCustomer(admin, detail, "cancelled", (b) =>
            bookingCancelledEmail(b, change.reason),
          ),
        ]
      : []),
  ]);
}

/**
 * Right after someone connects a calendar: adds their upcoming confirmed
 * sessions to it (the ones they run, or the ones they booked).
 */
export async function addUpcomingSessions(
  admin: SupabaseClient,
  conn: CalendarConnection,
): Promise<void> {
  if (!conn.add_sessions || !conn.is_active) return;
  const now = new Date().toISOString();
  const { data: running } = await admin
    .from("booking_staff")
    .select("booking_id")
    .eq("staff_id", conn.user_id)
    .eq("active", true);
  const runningIds = new Set(
    (running ?? []).map((r) => r.booking_id as string),
  );
  const filters = [`customer_id.eq.${conn.user_id}`];
  if (runningIds.size) filters.push(`id.in.(${[...runningIds].join(",")})`);
  const { data } = await admin
    .from("bookings")
    .select("*")
    .eq("status", "confirmed")
    .not("starts_at", "is", null)
    .gte("ends_at", now)
    .or(filters.join(","))
    .order("starts_at")
    .limit(50);
  const details = await loadBookingDetails(admin, (data ?? []) as Booking[]);
  const results = await Promise.allSettled(
    details.map((d) => {
      const ev = sessionEvent(d, runningIds.has(d.booking.id));
      return ev ? createSessionEvent(admin, conn, ev) : Promise.resolve("");
    }),
  );
  for (const r of results) {
    if (r.status === "rejected")
      console.error("[calendar backfill]", conn.id, r.reason);
  }
}

/** Emails the client a link to pay their balance. Returns false if not sent. */
export async function sendBalanceRequest(
  admin: SupabaseClient,
  bookingId: string,
  requestedAt: string,
): Promise<boolean> {
  const detail = await loadBookingDetail(admin, bookingId);
  if (!detail) return false;
  return emailCustomer(
    admin,
    detail,
    "balance_request",
    balanceRequestEmail,
    requestedAt,
  );
}
