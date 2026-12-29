"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { getSessionUser, isStaff, type SessionUser } from "@/lib/auth";
import {
  removeFromCalendars,
  runCancellationSideEffects,
  runManualBookingSideEffects,
  runStaffChangeSideEffects,
  sendBalanceRequest,
  type StaffChange,
} from "@/lib/bookings";
import { emailConfigured } from "@/lib/email/send";
import { googleCheck } from "@/lib/availability";
import { loadFiles, removeFile } from "@/lib/deliveries";
import { r2Configured } from "@/lib/r2";
import { publicEnv } from "@/lib/env";
import { normalizePhone } from "@/lib/phone";
import { isIsoDate, timeToMinutes, zonedTimeToUtc } from "@/lib/time";
import { createAdminClient } from "@/lib/supabase/server";
import {
  canPayBalance,
  MANUAL_METHOD_LABEL,
  type Booking,
  type Service,
} from "@/lib/types";

const Input = z.object({
  userId: z.uuid(),
  role: z.enum(["customer", "employee", "admin"]),
});

const LimitInput = z.object({
  serviceId: z.uuid(),
  // Blank means "no limit".
  maxHours: z.union([z.literal(""), z.coerce.number().int().min(1).max(168)]),
});

/**
 * Sets or clears the longest session customers can book for an hourly
 * service. A blank value removes the limit.
 */
export async function setServiceMaxHours(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");

  const { serviceId, maxHours } = LimitInput.parse({
    serviceId: formData.get("serviceId"),
    maxHours: String(formData.get("maxHours") ?? "").trim(),
  });

  const admin = createAdminClient();
  const { data: service, error: readErr } = await admin
    .from("services")
    .select("min_hours")
    .eq("id", serviceId)
    .single();
  if (readErr) throw new Error(readErr.message);
  // Raising the limit below the minimum would make the service unbookable.
  const value =
    maxHours === "" ? null : Math.max(maxHours, service.min_hours as number);

  const { error } = await admin
    .from("services")
    .update({ max_hours: value })
    .eq("id", serviceId);
  if (error) throw new Error(error.message);
  revalidatePath("/admin");
}

const StaffInput = z.object({
  serviceId: z.uuid(),
  staffIds: z.array(z.uuid()).max(50),
});

/**
 * Sets who can run a calendar-booked service. Each booking goes to one of
 * them who is free. Replaces the whole list; only current team members can
 * be on it. Bookings already made keep the person they had.
 */
export async function setServiceStaff(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");

  const { serviceId, staffIds } = StaffInput.parse({
    serviceId: formData.get("serviceId"),
    staffIds: [...new Set(formData.getAll("staffId").map(String))],
  });

  const admin = createAdminClient();
  const [serviceRes, teamRes] = await Promise.all([
    admin.from("services").select("scheduling").eq("id", serviceId).single(),
    staffIds.length
      ? admin
          .from("profiles")
          .select("id")
          .in("id", staffIds)
          .in("role", ["employee", "admin"])
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (serviceRes.error) throw new Error(serviceRes.error.message);
  if (teamRes.error) throw new Error(teamRes.error.message);
  if (serviceRes.data.scheduling !== "slot")
    throw new Error("Not a calendar-booked service");
  const keep = (teamRes.data ?? []).map((r) => r.id as string);

  const remove = admin
    .from("service_staff")
    .delete()
    .eq("service_id", serviceId);
  const { error: delErr } = keep.length
    ? await remove.not("staff_id", "in", `(${keep.join(",")})`)
    : await remove;
  if (delErr) throw new Error(delErr.message);
  if (keep.length) {
    const { error } = await admin.from("service_staff").upsert(
      keep.map((staff_id) => ({ service_id: serviceId, staff_id })),
      { onConflict: "service_id,staff_id", ignoreDuplicates: true },
    );
    if (error) throw new Error(error.message);
  }
  revalidatePath("/admin");
  redirect("/admin?notice=staff_saved#sessions");
}

/**
 * Changes a user's role. Server Actions are public HTTP endpoints, so the
 * admin check is repeated here rather than trusted from the page.
 */
export async function setUserRole(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");

  const { userId, role } = Input.parse({
    userId: formData.get("userId"),
    role: formData.get("role"),
  });
  // Stops the last admin locking everyone out by demoting themselves.
  if (userId === actor.id && role !== "admin") {
    throw new Error("You cannot remove your own admin role");
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("profiles")
    .update({ role })
    .eq("id", userId);
  if (error) throw new Error(error.message);
  if (role === "customer") {
    // Someone who left the team must stop being required for sessions, or
    // those services would wait on a calendar that is never checked again.
    const { error: staffErr } = await admin
      .from("service_staff")
      .delete()
      .eq("staff_id", userId);
    if (staffErr) throw new Error(staffErr.message);
  }
  revalidatePath("/admin");
  redirect(
    `/admin?notice=${role === "customer" ? "removed" : "role_saved"}#team`,
  );
}

const TeamInput = z.object({
  who: z.string().trim().min(3).max(200),
  role: z.enum(["employee", "admin"]),
});

/**
 * Adds someone to the team by the email or phone number they signed up
 * with. They must have an account already; customers are never listed on
 * the admin page, so this is how a new employee gets promoted.
 */
export async function addTeamMember(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");
  const parsed = TeamInput.safeParse({
    who: formData.get("who"),
    role: formData.get("role"),
  });
  if (!parsed.success) redirect("/admin?notice=team_not_found#team");
  const { who, role } = parsed.data;

  const admin = createAdminClient();
  const phone = who.includes("@") ? null : normalizePhone(who);
  const query = admin.from("profiles").select("id, role").limit(2);
  const { data: matches, error } = who.includes("@")
    ? await query.ilike("email", who.replace(/[%_\\]/g, "\\$&"))
    : phone
      ? await query.eq("phone", phone)
      : { data: [], error: null };
  if (error) throw new Error(error.message);
  if (matches?.length !== 1) redirect("/admin?notice=team_not_found#team");

  const { error: updErr } = await admin
    .from("profiles")
    .update({ role })
    .eq("id", matches[0].id);
  if (updErr) throw new Error(updErr.message);
  revalidatePath("/admin");
  redirect("/admin?notice=team_added#team");
}

// ---------------------------------------------------------------------------
// Balances (employees and admins)
// ---------------------------------------------------------------------------

/** Dollars typed by staff ("150", "149.99") to cents. Blank stays undefined. */
const Dollars = z
  .string()
  .trim()
  .regex(/^\d{1,6}(\.\d{1,2})?$/, "invalid_amount")
  .transform((v) => Math.round(Number(v) * 100))
  .refine((c) => c > 0, "invalid_amount");

const PaidInput = z.object({
  bookingId: z.uuid(),
  method: z.enum(["cash", "card_in_person", "transfer", "other"]),
  amount: z.union([z.literal(""), Dollars]),
  note: z.string().trim().max(200),
});

const QuoteInput = z.object({ bookingId: z.uuid(), price: Dollars });
const VoidInput = z.object({ paymentId: z.uuid() });

/** Errors from the SQL functions that staff can act on. */
const KNOWN_ERRORS = new Set([
  "email_off",
  "email_failed",
  "not_payable",
  "quote_pending",
  "nothing_due",
  "invalid_amount",
  "not_quotable",
]);

const nameOf = (u: SessionUser) => u.fullName || u.email || "staff";

async function requireStaffAction(): Promise<SessionUser> {
  // Server Actions are public endpoints: check the role on every call.
  const actor = await getSessionUser();
  if (!isStaff(actor)) throw new Error("Forbidden");
  return actor!;
}

function done(bookingId: string, notice: string, change: StaffChange): never {
  after(() =>
    runStaffChangeSideEffects(createAdminClient(), bookingId, change).catch(
      (err) => console.error("[admin] side effects failed", err),
    ),
  );
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  redirect(`/admin?notice=${notice}#balances`);
}

function fail(code: string): never {
  redirect(`/admin?notice=${KNOWN_ERRORS.has(code) ? code : "error"}#balances`);
}

/**
 * Marks money taken outside the website (cash, card at the studio, a
 * transfer) as paid against a booking. A blank amount means the whole
 * balance; a smaller amount records a part payment.
 */
export async function markBalancePaid(formData: FormData): Promise<void> {
  const actor = await requireStaffAction();
  const parsed = PaidInput.safeParse({
    bookingId: formData.get("bookingId"),
    method: formData.get("method"),
    amount: String(formData.get("amount") ?? ""),
    note: String(formData.get("note") ?? ""),
  });
  if (!parsed.success) fail("invalid_amount");
  const { bookingId, method, amount, note } = parsed.data;

  const { data, error } = await createAdminClient()
    .rpc("record_manual_payment", {
      p_booking: bookingId,
      p_actor: actor.id,
      p_method: method,
      p_amount_cents: amount === "" ? null : amount,
      p_note: note || null,
    })
    .single<{ id: string; amount_cents: number }>();
  if (error || !data) fail(error?.message ?? "error");

  done(bookingId, "paid", {
    kind: "payment",
    paymentId: data.id,
    amountCents: data.amount_cents,
    method: MANUAL_METHOD_LABEL[method],
    note: note || null,
    by: nameOf(actor),
  });
}

const PaidInPersonInput = z.object({
  bookingId: z.uuid(),
  method: z.enum(["cash", "card_in_person", "transfer", "other"]),
  complete: z.boolean(),
});

/**
 * Cash bookings: marks them paid at the studio, and done too if asked.
 * Records any balance still owed, unlocks the final files (emailing the
 * client that they're ready) and tells the finance channel.
 */
export async function markPaidInPerson(formData: FormData): Promise<void> {
  const actor = await requireStaffAction();
  const parsed = PaidInPersonInput.safeParse({
    bookingId: formData.get("bookingId"),
    method: formData.get("method") ?? "cash",
    complete: formData.get("complete") === "1",
  });
  if (!parsed.success) redirect("/admin?notice=error");
  const { bookingId, method, complete } = parsed.data;

  const { data, error } = await createAdminClient()
    .rpc("mark_paid_in_person", {
      p_booking: bookingId,
      p_actor: actor.id,
      p_method: method,
      p_complete: complete,
    })
    .single<{ payment_id: string | null; amount_cents: number }>();
  if (error || !data) {
    const code = error?.message;
    redirect(
      `/admin?notice=${code === "already_paid" ? "already_paid" : code === "not_payable" ? "not_payable" : "error"}`,
    );
  }
  after(() =>
    runStaffChangeSideEffects(createAdminClient(), bookingId, {
      kind: "paid_in_person",
      paymentId: data.payment_id,
      amountCents: data.amount_cents,
      method: MANUAL_METHOD_LABEL[method],
      by: nameOf(actor),
      completed: complete,
    }).catch((err) => console.error("[admin] side effects failed", err)),
  );
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  redirect(`/admin?notice=${complete ? "paid_and_done" : "paid_in_person"}`);
}

/**
 * Admins only: takes back "paid at the studio" on a cash booking marked by
 * mistake, locking the finals again. A recorded payment is undone
 * separately, under "Marked paid by staff".
 */
export async function undoPaidInPerson(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");
  const bookingId = z.uuid().safeParse(formData.get("bookingId"));
  if (!bookingId.success) redirect("/admin?notice=error");
  await createAdminClient()
    .from("bookings")
    .update({
      paid_in_person_at: null,
      paid_in_person_by: null,
      files_notified_at: null,
    })
    .eq("id", bookingId.data)
    .eq("pay_in_person", true);
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  redirect("/admin?notice=paid_undone");
}

/** Sets the final price on quote-priced work, opening a balance for the client. */
export async function setQuotedPrice(formData: FormData): Promise<void> {
  const actor = await requireStaffAction();
  const parsed = QuoteInput.safeParse({
    bookingId: formData.get("bookingId"),
    price: String(formData.get("price") ?? ""),
  });
  if (!parsed.success) fail("invalid_amount");
  const { bookingId, price } = parsed.data;

  const { error } = await createAdminClient().rpc("set_quoted_price", {
    p_booking: bookingId,
    p_total_cents: price,
  });
  if (error) fail(error.message);

  done(bookingId, "quoted", { kind: "quote", by: nameOf(actor) });
}

/**
 * Takes back a payment that was marked paid by mistake. Admins only, so a
 * record of money received cannot quietly disappear. Online card payments
 * are refunded in Square instead.
 */
export async function undoManualPayment(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");
  const { paymentId } = VoidInput.parse({
    paymentId: formData.get("paymentId"),
  });

  const admin = createAdminClient();
  const { data: payment } = await admin
    .from("payments")
    .select("amount_cents")
    .eq("id", paymentId)
    .maybeSingle();
  const { data: bookingId, error } = await admin.rpc("void_manual_payment", {
    p_payment: paymentId,
  });
  if (error) fail("error");
  if (!bookingId || !payment) redirect("/admin?notice=already_undone#balances");

  done(bookingId as string, "undone", {
    kind: "voided",
    amountCents: payment.amount_cents as number,
    by: nameOf(actor),
  });
}

/**
 * Emails the client a link to pay what they owe, e.g. once a final master is
 * delivered. Can be sent again later as a reminder.
 */
export async function requestBalance(formData: FormData): Promise<void> {
  await requireStaffAction();
  const bookingId = z.uuid().safeParse(formData.get("bookingId"));
  if (!bookingId.success) fail("error");

  const admin = createAdminClient();
  const { data } = await admin
    .from("bookings")
    .select("*")
    .eq("id", bookingId.data)
    .maybeSingle();
  if (!data || !canPayBalance(data as Booking)) fail("nothing_due");
  if (!emailConfigured()) fail("email_off");

  const requestedAt = new Date().toISOString();
  let sent = false;
  try {
    sent = await sendBalanceRequest(admin, bookingId.data, requestedAt);
  } catch (err) {
    console.error("[admin] balance request email failed", err);
  }
  if (!sent) fail("email_failed");

  await admin
    .from("bookings")
    .update({ balance_requested_at: requestedAt })
    .eq("id", bookingId.data);
  revalidatePath("/admin");
  redirect("/admin?notice=requested#balances");
}

const StatusInput = z.object({
  bookingId: z.uuid(),
  to: z.enum(["completed", "cancelled", "confirmed"]),
  reason: z.string().trim().max(500),
  emailClient: z.boolean(),
});

/** Which status a booking may move to from which. "confirmed" undoes "completed". */
const ALLOWED_FROM: Record<
  z.infer<typeof StatusInput>["to"],
  Booking["status"][]
> = {
  completed: ["confirmed"],
  cancelled: ["confirmed", "pending_payment"],
  confirmed: ["completed"],
};

/**
 * Marks a booking done, cancels it, or reopens one marked done by mistake.
 * Cancelling frees the team's time (a database trigger releases the slot),
 * takes it off calendars and alerts the team. Refunds are made in Square.
 */
export async function setBookingStatus(formData: FormData): Promise<void> {
  const actor = await requireStaffAction();
  const parsed = StatusInput.safeParse({
    bookingId: formData.get("bookingId"),
    to: formData.get("to"),
    reason: String(formData.get("reason") ?? ""),
    emailClient: formData.get("emailClient") === "on",
  });
  if (!parsed.success) redirect("/admin?notice=error");
  const { bookingId, to, reason, emailClient } = parsed.data;

  const admin = createAdminClient();
  // Only from an allowed status, so two staff clicking at once can't clash.
  const { data, error } = await admin
    .from("bookings")
    .update({
      status: to,
      ...(to === "cancelled" ? { hold_expires_at: null } : {}),
    })
    .eq("id", bookingId)
    .in("status", ALLOWED_FROM[to])
    .select("id");
  if (error) {
    console.error("[admin] status change failed", error);
    redirect("/admin?notice=error");
  }
  if (!data?.length) redirect("/admin?notice=status_stale");

  if (to === "cancelled") {
    after(() =>
      runCancellationSideEffects(admin, bookingId, {
        by: nameOf(actor),
        reason: reason || null,
        emailClient,
      }).catch((err) =>
        console.error("[admin] cancellation side effects failed", err),
      ),
    );
  }
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  redirect(
    `/admin?notice=${to === "completed" ? "marked_done" : to === "confirmed" ? "reopened" : "booking_cancelled"}`,
  );
}

/**
 * Deletes a booking outright. Admins only, and only when no money was taken:
 * paid bookings are cancelled instead, so payment records are kept.
 */
export async function deleteBooking(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");
  const bookingId = z.uuid().safeParse(formData.get("bookingId"));
  if (!bookingId.success) redirect("/admin?notice=error");

  const admin = createAdminClient();
  const { data: booking } = await admin
    .from("bookings")
    .select("*")
    .eq("id", bookingId.data)
    .maybeSingle();
  if (!booking) redirect("/admin?notice=status_stale");
  if (booking.amount_paid_cents > 0) redirect("/admin?notice=delete_paid");

  await removeFromCalendars(admin, booking as Booking);
  // Its delivery files go too (best-effort; R2 deletes them after 90 days anyway).
  if (r2Configured()) {
    const files =
      (await loadFiles(admin, [bookingId.data])).get(bookingId.data) ?? [];
    await Promise.allSettled(
      files
        .filter((f) => f.status !== "removed")
        .map((f) => removeFile(admin, f)),
    );
  }
  const { error } = await admin
    .from("bookings")
    .delete()
    .eq("id", bookingId.data);
  if (error) {
    console.error("[admin] delete failed", error);
    redirect("/admin?notice=error");
  }
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  redirect("/admin?notice=booking_deleted");
}

// ---------------------------------------------------------------------------
// Sharing out the work
// ---------------------------------------------------------------------------

const BookingIdInput = z.object({ bookingId: z.uuid() });

function back(notice: string, anchor = "work"): never {
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  redirect(`/admin?notice=${notice}#${anchor}`);
}

function sideEffects(bookingId: string, change: StaffChange) {
  after(() =>
    runStaffChangeSideEffects(createAdminClient(), bookingId, change).catch(
      (err) => console.error("[admin] side effects failed", err),
    ),
  );
}

function bookingIdFrom(formData: FormData): string {
  const parsed = BookingIdInput.safeParse({
    bookingId: formData.get("bookingId"),
  });
  if (!parsed.success) back("error");
  return parsed.data.bookingId;
}

/**
 * Offers a session to the rest of the team, or takes the offer back. The
 * person running it can do this for their own session; admins for any.
 * They stay on it until someone takes it.
 */
export async function offerSession(formData: FormData): Promise<void> {
  const actor = await requireStaffAction();
  const bookingId = bookingIdFrom(formData);
  const withdraw = formData.get("withdraw") === "1";
  const admin = createAdminClient();

  const { data: booking } = await admin
    .from("bookings")
    .select("status, starts_at")
    .eq("id", bookingId)
    .maybeSingle();
  const upcoming =
    booking?.status === "confirmed" &&
    booking.starts_at &&
    Date.parse(booking.starts_at) > Date.now();
  if (!upcoming) back("status_stale");

  const base = admin
    .from("booking_staff")
    .update(
      withdraw
        ? { offered_at: null, offered_by: null }
        : { offered_at: new Date().toISOString(), offered_by: actor.id },
    )
    .eq("booking_id", bookingId)
    .eq("active", true);
  const scoped = actor.role === "admin" ? base : base.eq("staff_id", actor.id);
  const q = withdraw
    ? scoped.not("offered_at", "is", null)
    : scoped.is("offered_at", null);
  const { data, error } = await q.select("booking_id");
  if (error) {
    console.error("[admin] offer failed", error);
    back("error");
  }
  if (!data?.length) back("status_stale");
  if (!withdraw) sideEffects(bookingId, { kind: "offered", by: nameOf(actor) });
  back(withdraw ? "offer_withdrawn" : "offered");
}

/**
 * Takes an offered session. The taker's Google Calendars are checked first,
 * and the database refuses it if they already have a session then.
 */
export async function takeSession(formData: FormData): Promise<void> {
  const actor = await requireStaffAction();
  const bookingId = bookingIdFrom(formData);
  const admin = createAdminClient();

  const { data: booking } = await admin
    .from("bookings")
    .select("starts_at, ends_at, service_id")
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking?.starts_at || !booking.ends_at) back("status_stale");

  const { data: svc } = await admin
    .from("services")
    .select("buffer_minutes")
    .eq("id", booking.service_id)
    .maybeSingle();
  const pad = ((svc?.buffer_minutes as number | undefined) ?? 0) * 60_000;
  const check = await googleCheck(
    admin,
    actor.id,
    Date.parse(booking.starts_at),
    Date.parse(booking.ends_at),
    pad,
  );
  if (check === "no_calendar") back("take_no_calendar");
  if (check === "busy") back("take_busy");
  if (check === "unavailable") back("take_calendar_down");

  const { data: fromId, error } = await admin.rpc("take_offered_session", {
    p_booking: bookingId,
    p_staff: actor.id,
  });
  if (error) {
    if (error.code === "23P01") back("take_busy");
    if (["not_offered", "already_on_session"].includes(error.message))
      back(error.message);
    console.error("[admin] take failed", error);
    back("error");
  }
  const { data: from } = await admin
    .from("profiles")
    .select("full_name, email")
    .eq("id", fromId as string)
    .maybeSingle();
  sideEffects(bookingId, {
    kind: "taken",
    fromStaffId: fromId as string,
    fromName: from?.full_name || from?.email || "a team member",
    by: nameOf(actor),
  });
  back("taken");
}

/** Claims a paid request. First come, first served. */
export async function claimRequest(formData: FormData): Promise<void> {
  const actor = await requireStaffAction();
  const bookingId = bookingIdFrom(formData);
  const { error } = await createAdminClient().rpc("claim_request", {
    p_booking: bookingId,
    p_staff: actor.id,
  });
  if (error) {
    if (error.message === "already_claimed") back("already_claimed");
    console.error("[admin] claim failed", error);
    back("error");
  }
  sideEffects(bookingId, { kind: "claimed", by: nameOf(actor) });
  back("claimed");
}

/** Lets a claimed request go, so someone else can claim it. Claimer or admin. */
export async function releaseRequest(formData: FormData): Promise<void> {
  const actor = await requireStaffAction();
  const bookingId = bookingIdFrom(formData);
  let q = createAdminClient()
    .from("bookings")
    .update({ claimed_by: null, claimed_at: null })
    .eq("id", bookingId)
    .not("claimed_by", "is", null);
  if (actor.role !== "admin") q = q.eq("claimed_by", actor.id);
  const { data, error } = await q.select("id");
  if (error) {
    console.error("[admin] release failed", error);
    back("error");
  }
  if (!data?.length) back("status_stale");
  sideEffects(bookingId, { kind: "released", by: nameOf(actor) });
  back("released");
}

// ---------------------------------------------------------------------------
// Prices (admins only)
// ---------------------------------------------------------------------------

/** Dollars and cents as typed, zero allowed, as cents. */
const Money = z
  .string()
  .trim()
  .regex(/^\d{1,6}(\.\d{1,2})?$/)
  .transform((v) => Math.round(Number(v) * 100));

const BalanceInput = z.object({ bookingId: z.uuid(), balance: Money });

/**
 * Changes what a client still owes on a booking that isn't paid in full.
 * Only the remaining balance moves; money already paid is left alone.
 */
export async function setBookingBalance(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");
  const parsed = BalanceInput.safeParse({
    bookingId: formData.get("bookingId"),
    balance: String(formData.get("balance") ?? "").trim(),
  });
  if (!parsed.success) back("invalid_price", "balances");
  const { bookingId, balance } = parsed.data;

  const admin = createAdminClient();
  const { data: before } = await admin
    .from("bookings")
    .select("balance_cents")
    .eq("id", bookingId)
    .maybeSingle();
  if (!before) back("status_stale", "balances");
  const { error } = await admin.rpc("set_booking_balance", {
    p_booking: bookingId,
    p_balance_cents: balance,
  });
  if (error) {
    if (error.message === "not_priceable") back("not_editable", "balances");
    if (error.message === "invalid_amount") back("invalid_price", "balances");
    console.error("[admin] balance change failed", error);
    back("error", "balances");
  }
  if (balance !== before.balance_cents) {
    sideEffects(bookingId, {
      kind: "price",
      previousBalanceCents: before.balance_cents as number,
      by: nameOf(actor),
    });
  }
  back("price_saved", "balances");
}

const ServicePriceInput = z.object({
  serviceId: z.uuid(),
  price: z.union([z.literal(""), Money]),
  deposit: z.union([z.literal(""), Money]),
  depositPercent: z.union([
    z.literal(""),
    z.coerce.number().int().min(1).max(100),
  ]),
});

/**
 * Changes what a service costs from now on. Bookings already made keep the
 * price they were booked at.
 */
export async function setServicePrices(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");
  const parsed = ServicePriceInput.safeParse({
    serviceId: formData.get("serviceId"),
    price: String(formData.get("price") ?? ""),
    deposit: String(formData.get("deposit") ?? ""),
    depositPercent: String(formData.get("depositPercent") ?? "").trim(),
  });
  if (!parsed.success) back("invalid_price", "prices");
  const { serviceId, price, deposit, depositPercent } = parsed.data;

  const admin = createAdminClient();
  const { data: svc } = await admin
    .from("services")
    .select("pricing")
    .eq("id", serviceId)
    .maybeSingle();
  if (!svc) back("error", "prices");
  const update: Record<string, number | null> = {};
  if (svc.pricing !== "quote") {
    if (price === "" || price <= 0) back("invalid_price", "prices");
    if (deposit !== "" && deposit > price) back("deposit_too_high", "prices");
    update.price_cents = price;
    // A fixed deposit takes priority; blank uses the percentage instead.
    update.fixed_deposit_cents = deposit === "" ? null : deposit;
    if (depositPercent !== "") update.deposit_percent = depositPercent;
  } else {
    // Quote work is booked with its deposit; the rest is quoted later.
    if (deposit === "" || deposit <= 0) back("invalid_price", "prices");
    update.fixed_deposit_cents = deposit;
  }
  const { error } = await admin
    .from("services")
    .update(update)
    .eq("id", serviceId);
  if (error) {
    console.error("[admin] service price change failed", error);
    back("error", "prices");
  }
  revalidatePath("/");
  revalidatePath("/book");
  back("prices_saved", "prices");
}

const AddonPriceInput = z.object({ addonId: z.uuid(), price: Money });

/** Changes an add-on's price for future bookings. */
export async function setAddonPrice(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");
  const parsed = AddonPriceInput.safeParse({
    addonId: formData.get("addonId"),
    price: String(formData.get("price") ?? ""),
  });
  if (!parsed.success) back("invalid_price", "prices");
  const { error } = await createAdminClient()
    .from("service_addons")
    .update({ price_cents: parsed.data.price })
    .eq("id", parsed.data.addonId);
  if (error) {
    console.error("[admin] add-on price change failed", error);
    back("error", "prices");
  }
  revalidatePath("/");
  revalidatePath("/book");
  back("prices_saved", "prices");
}

// ---------------------------------------------------------------------------
// Cash bookings (admins only)
// ---------------------------------------------------------------------------

const ManualInput = z.object({
  who: z.string().trim().min(3).max(200),
  serviceId: z.uuid(),
  date: z.string().refine(isIsoDate),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  hours: z.union([z.literal(""), z.coerce.number().int().min(1).max(24)]),
  staffId: z.union([z.literal(""), z.uuid()]),
  notes: z.string().trim().max(2000),
  emailClient: z.boolean(),
});

function manualFail(notice: string): never {
  redirect(`/admin?notice=${notice}#manual`);
}

/**
 * Adds a confirmed session for a client paying cash in person. Nothing is
 * charged or owed online: the booking exists for the team alert, calendar
 * events, and the client's confirmation and reminder. The client must
 * already have an active account.
 */
export async function createManualBooking(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");
  const parsed = ManualInput.safeParse({
    who: String(formData.get("who") ?? ""),
    serviceId: formData.get("serviceId"),
    date: String(formData.get("date") ?? ""),
    time: String(formData.get("time") ?? ""),
    hours: String(formData.get("hours") ?? "").trim(),
    staffId: String(formData.get("staffId") ?? ""),
    notes: String(formData.get("notes") ?? ""),
    emailClient: formData.get("emailClient") === "on",
  });
  if (!parsed.success) manualFail("manual_invalid");
  const { who, serviceId, date, time, hours, staffId, notes, emailClient } =
    parsed.data;

  const admin = createAdminClient();

  // The client: one active account matching the email or phone.
  const phone = who.includes("@") ? null : normalizePhone(who);
  const query = admin.from("profiles").select("id, is_active").limit(2);
  const { data: matches, error: findErr } = who.includes("@")
    ? await query.ilike("email", who.replace(/[%_\\]/g, "\\$&"))
    : phone
      ? await query.eq("phone", phone)
      : { data: [], error: null };
  if (findErr) throw new Error(findErr.message);
  if (matches?.length !== 1) manualFail("manual_no_account");
  if (!matches[0].is_active) manualFail("manual_inactive");
  const customerId = matches[0].id as string;

  const { data: svc } = await admin
    .from("services")
    .select("*")
    .eq("id", serviceId)
    .eq("scheduling", "slot")
    .eq("is_active", true)
    .maybeSingle();
  if (!svc) manualFail("manual_invalid");
  const service = svc as Service;
  if (service.pricing === "hourly" && hours === "") manualFail("manual_hours");
  const minutes =
    service.pricing === "hourly"
      ? (hours as number) * 60
      : service.duration_minutes;

  const startsAt = zonedTimeToUtc(
    date,
    timeToMinutes(time),
    publicEnv.studioTimezone,
  );
  const start = startsAt.getTime();
  if (start <= Date.now()) manualFail("manual_past");
  const end = start + minutes * 60_000;

  // Who could run it: the person picked, or anyone on the service's team.
  let candidates: string[];
  if (staffId) {
    candidates = [staffId];
  } else {
    const { data: team } = await admin
      .from("service_staff")
      .select("staff_id")
      .eq("service_id", serviceId);
    candidates = (team ?? []).map((r) => r.staff_id as string);
    if (!candidates.length) manualFail("manual_no_team");
  }
  // Their Google Calendars must be clear too. Someone with no calendar
  // connected is only checked against sessions booked here.
  const pad = service.buffer_minutes * 60_000;
  const checks = await Promise.all(
    candidates.map((id) => googleCheck(admin, id, start, end, pad)),
  );
  const free = candidates.filter(
    (_, i) => checks[i] === "free" || checks[i] === "no_calendar",
  );
  if (!free.length) {
    manualFail(
      checks.includes("unavailable") ? "take_calendar_down" : "manual_busy",
    );
  }

  const { data: booking, error } = await admin.rpc("create_manual_booking", {
    p_customer: customerId,
    p_service: serviceId,
    p_starts_at: startsAt.toISOString(),
    p_hours: service.pricing === "hourly" ? hours : null,
    p_notes: notes || null,
    p_staff: free,
    p_created_by: actor.id,
  });
  if (error) {
    if (error.code === "23P01") manualFail("manual_busy");
    if (error.message === "customer_not_found") manualFail("manual_inactive");
    if (error.message === "in_the_past") manualFail("manual_past");
    if (error.message === "invalid_hours") manualFail("manual_hours");
    console.error("[admin] manual booking failed", error);
    manualFail("error");
  }
  const bookingId = (booking as Booking).id;
  after(() =>
    runManualBookingSideEffects(
      createAdminClient(),
      bookingId,
      emailClient,
    ).catch((err) =>
      console.error("[admin] manual booking side effects failed", err),
    ),
  );
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  manualFail("manual_added");
}
