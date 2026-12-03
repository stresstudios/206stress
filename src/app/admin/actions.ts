"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { getSessionUser, isStaff, type SessionUser } from "@/lib/auth";
import { runStaffChangeSideEffects, type StaffChange } from "@/lib/bookings";
import { createAdminClient } from "@/lib/supabase/server";
import { MANUAL_METHOD_LABEL } from "@/lib/types";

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

  const { error } = await createAdminClient().from("profiles").update({ role }).eq("id", userId);
  if (error) throw new Error(error.message);
  revalidatePath("/admin");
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
    .single<{ amount_cents: number }>();
  if (error || !data) fail(error?.message ?? "error");

  done(bookingId, "paid", {
    kind: "payment",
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
  const { data: bookingId, error } = await admin.rpc("void_manual_payment", { p_payment: paymentId });
  if (error) fail("error");
  if (!bookingId || !payment) redirect("/admin?notice=already_undone#balances");

  done(bookingId as string, "undone", {
    kind: "voided",
    amountCents: payment.amount_cents as number,
    by: nameOf(actor),
  });
}
