"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { getSessionUser, isStaff, type SessionUser } from "@/lib/auth";
import {
  removeFromCalendars,
  runCancellationSideEffects,
  runStaffChangeSideEffects,
  sendBalanceRequest,
  type StaffChange,
} from "@/lib/bookings";
import { sendDiscordTest } from "@/lib/discord";
import { emailConfigured } from "@/lib/email/send";
import { normalizePhone } from "@/lib/phone";
import { createAdminClient } from "@/lib/supabase/server";
import { canPayBalance, MANUAL_METHOD_LABEL, type Booking } from "@/lib/types";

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
  const value = maxHours === "" ? null : Math.max(maxHours, service.min_hours as number);

  const { error } = await admin.from("services").update({ max_hours: value }).eq("id", serviceId);
  if (error) throw new Error(error.message);
  revalidatePath("/admin");
}

const StaffInput = z.object({
  serviceId: z.uuid(),
  staffIds: z.array(z.uuid()).max(50),
});

/**
 * Sets who must ALL be free (and get the calendar invite) for a
 * calendar-booked service. Replaces the whole list; only current team
 * members can be on it. Bookings already made keep the people they had.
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
      ? admin.from("profiles").select("id").in("id", staffIds).in("role", ["employee", "admin"])
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (serviceRes.error) throw new Error(serviceRes.error.message);
  if (teamRes.error) throw new Error(teamRes.error.message);
  if (serviceRes.data.scheduling !== "slot") throw new Error("Not a calendar-booked service");
  const keep = (teamRes.data ?? []).map((r) => r.id as string);

  const remove = admin.from("service_staff").delete().eq("service_id", serviceId);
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
  const { error } = await admin.from("profiles").update({ role }).eq("id", userId);
  if (error) throw new Error(error.message);
  if (role === "customer") {
    // Someone who left the team must stop being required for sessions, or
    // those services would wait on a calendar that is never checked again.
    const { error: staffErr } = await admin.from("service_staff").delete().eq("staff_id", userId);
    if (staffErr) throw new Error(staffErr.message);
  }
  revalidatePath("/admin");
  redirect(`/admin?notice=${role === "customer" ? "removed" : "role_saved"}#team`);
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
  const parsed = TeamInput.safeParse({ who: formData.get("who"), role: formData.get("role") });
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

  const { error: updErr } = await admin.from("profiles").update({ role }).eq("id", matches[0].id);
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
    runStaffChangeSideEffects(createAdminClient(), bookingId, change).catch((err) =>
      console.error("[admin] side effects failed", err),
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
  const { paymentId } = VoidInput.parse({ paymentId: formData.get("paymentId") });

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
  const { data } = await admin.from("bookings").select("*").eq("id", bookingId.data).maybeSingle();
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

/** Posts a sample booking to the Discord channel so admins can check the webhook. */
export async function testDiscord(): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");
  let notice = "discord_sent";
  try {
    if (!(await sendDiscordTest())) notice = "discord_off";
  } catch (err) {
    console.error("[discord test]", err);
    notice = "discord_failed";
  }
  redirect(`/admin?notice=${notice}`);
}

const StatusInput = z.object({
  bookingId: z.uuid(),
  to: z.enum(["completed", "cancelled", "confirmed"]),
  reason: z.string().trim().max(500),
  emailClient: z.boolean(),
});

/** Which status a booking may move to from which. "confirmed" undoes "completed". */
const ALLOWED_FROM: Record<z.infer<typeof StatusInput>["to"], Booking["status"][]> = {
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
    .update({ status: to, ...(to === "cancelled" ? { hold_expires_at: null } : {}) })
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
      }).catch((err) => console.error("[admin] cancellation side effects failed", err)),
    );
  }
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  redirect(
    `/admin?notice=${to === "completed" ? "marked_done" : to === "confirmed" ? "reopened" : "booking_cancelled"}`,
  );
}

/**
 * Deletes a booking outright. Admins only, and only when no money was taken
 * (or it's a team-only test booking): paid bookings are cancelled instead,
 * so payment records are kept.
 */
export async function deleteBooking(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");
  const bookingId = z.uuid().safeParse(formData.get("bookingId"));
  if (!bookingId.success) redirect("/admin?notice=error");

  const admin = createAdminClient();
  const { data: booking } = await admin
    .from("bookings")
    .select("*, services(team_only)")
    .eq("id", bookingId.data)
    .maybeSingle();
  if (!booking) redirect("/admin?notice=status_stale");
  const teamOnly = (booking.services as { team_only: boolean } | null)?.team_only ?? false;
  if (booking.amount_paid_cents > 0 && !teamOnly) redirect("/admin?notice=delete_paid");

  await removeFromCalendars(admin, booking as Booking);
  const { error } = await admin.from("bookings").delete().eq("id", bookingId.data);
  if (error) {
    console.error("[admin] delete failed", error);
    redirect("/admin?notice=error");
  }
  revalidatePath("/admin");
  revalidatePath("/dashboard");
  redirect("/admin?notice=booking_deleted");
}
