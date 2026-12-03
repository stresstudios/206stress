import "server-only";
import { publicEnv, serverEnv } from "../env";
import { formatMoney, formatWhen } from "../time";
import { balanceDueCents, type Booking } from "../types";
import { larkApi, larkAppConfigured, postCard, type LarkCard } from "./client";

export interface BookingDetail {
  booking: Booking;
  serviceName: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  staffNames: string[];
  /** Paid extras on this booking, e.g. "Rush mix and master". */
  addonNames: string[];
}

/** "Tracking Session + Rush mix and master", for compact one-line labels. */
export const serviceLabel = (d: BookingDetail) => [d.serviceName, ...d.addonNames].join(" + ");

const md = (content: string) => ({ tag: "div", text: { tag: "lark_md", content } });

function card(template: string, title: string, lines: string[], link?: string): LarkCard {
  const elements: unknown[] = [md(lines.join("\n"))];
  if (link) {
    elements.push({
      tag: "action",
      actions: [
        { tag: "button", text: { tag: "plain_text", content: "View receipt" }, url: link, type: "default" },
      ],
    });
  }
  return {
    config: { wide_screen_mode: true },
    header: { template, title: { tag: "plain_text", content: title } },
    elements,
  };
}

function sessionLines(d: BookingDetail): string[] {
  const { booking: b } = d;
  return [
    `**Service:** ${d.serviceName}${b.hours ? ` (${b.hours} hr)` : ""}`,
    ...(d.addonNames.length ? [`**Add-ons:** ${d.addonNames.join(", ")}`] : []),
    `**When:** ${formatWhen(b, publicEnv.studioTimezone)}`,
    `**Client:** ${d.customerName}${d.customerEmail ? ` (${d.customerEmail})` : ""}`,
    ...(d.customerPhone ? [`**Phone:** ${d.customerPhone}`] : []),
    `**Team:** ${d.staffNames.join(", ") || "unassigned"}`,
  ];
}

/** "Paid $90 of $180 (balance due $90)", or the deposit-only wording for quotes. */
function paidLine(b: BookingDetail["booking"]): string {
  if (b.quote_required) {
    return `**Paid:** ${formatMoney(b.amount_paid_cents, b.currency)} deposit. **Final price still to be quoted.**`;
  }
  const balance = b.total_cents - b.amount_paid_cents;
  return (
    `**Paid:** ${formatMoney(b.amount_paid_cents, b.currency)} of ${formatMoney(b.total_cents, b.currency)}` +
    (balance > 0
      ? ` (balance due ${formatMoney(balance, b.currency)})`
      : balance < 0
        ? ` (**overpaid by ${formatMoney(-balance, b.currency)}**, refund the difference)`
        : " (paid in full)")
  );
}

export function notifyBookingConfirmed(d: BookingDetail) {
  const { booking: b } = d;
  // Requests have no slot: someone on the team has to pick them up.
  const isRequest = !b.starts_at;
  return postCard(
    "bookings",
    card(
      isRequest ? "orange" : "green",
      isRequest
        ? b.quote_required
          ? "New request: quote needed"
          : "New request: needs scheduling"
        : "Booking confirmed",
      [
        ...sessionLines(d),
        paidLine(b),
        ...(b.notes ? [`**${isRequest ? "Project details" : "Notes"}:** ${b.notes}`] : []),
      ],
    ),
  );
}

export interface ReceiptInput {
  amountCents: number;
  currency: string;
  receiptUrl: string | null;
  /** "Square payment abc123", or "Cash, marked paid by Sam". */
  source: string;
  note?: string | null;
}

/** Posts a payment to the finance channel. `balance` marks money paid after confirmation. */
export function notifyPaymentReceipt(d: BookingDetail, payment: ReceiptInput, balance = false) {
  const { booking: b } = d;
  const kind = balance
    ? "Balance payment"
    : b.quote_required || (b.payment_option === "deposit" && b.amount_paid_cents < b.total_cents)
      ? "Deposit"
      : "Payment";
  return postCard(
    "finance",
    card(
      "blue",
      `${kind} received: ${formatMoney(payment.amountCents, payment.currency)}`,
      [
        `**Client:** ${d.customerName}`,
        `**Service:** ${serviceLabel(d)}`,
        `**Session:** ${formatWhen(b, publicEnv.studioTimezone)}`,
        paidLine(b),
        `**Paid by:** ${payment.source}`,
        ...(payment.note ? [`**Note:** ${payment.note}`] : []),
      ],
      payment.receiptUrl ?? undefined,
    ),
  );
}

/** A payment staff marked by mistake was taken back off the booking. */
export function notifyPaymentVoided(d: BookingDetail, amountCents: number, by: string) {
  return postCard(
    "finance",
    card("grey", `Payment removed: ${formatMoney(amountCents, d.booking.currency)}`, [
      `**Client:** ${d.customerName}`,
      `**Service:** ${serviceLabel(d)}`,
      paidLine(d.booking),
      `**Removed by:** ${by}`,
    ]),
  );
}

/** The final price of quote-priced work was set, so a balance is now due. */
export function notifyQuoteSet(d: BookingDetail, by: string) {
  return postCard(
    "finance",
    card("turquoise", `Quote set: ${formatMoney(d.booking.total_cents, d.booking.currency)}`, [
      `**Client:** ${d.customerName}${d.customerEmail ? ` (${d.customerEmail})` : ""}`,
      `**Service:** ${serviceLabel(d)}`,
      paidLine(d.booking),
      `**Set by:** ${by}`,
      "The client can now pay the balance from My bookings.",
    ]),
  );
}

/** Money arrived for a booking that can no longer be honoured. */
export function notifyPaymentConflict(d: BookingDetail, squarePaymentId: string, amountCents: number) {
  return postCard(
    "finance",
    card("red", "Action needed: refund required", [
      `A payment of **${formatMoney(amountCents, d.booking.currency)}** arrived for a booking that is ${d.booking.status} (slot no longer available).`,
      ...sessionLines(d),
      `**Square payment:** ${squarePaymentId}`,
      "Refund it in the Square Dashboard, or rebook the client manually.",
    ]),
  );
}

export function scheduleCard(title: string, sessions: BookingDetail[]): LarkCard {
  const lines = sessions.length
    ? sessions.map((d) => {
        const balance = balanceDueCents(d.booking);
        return (
          `**${formatWhen(d.booking, publicEnv.studioTimezone)}**\n` +
          `${serviceLabel(d)} with ${d.customerName}\n` +
          `Team: ${d.staffNames.join(", ") || "unassigned"}` +
          (balance ? `\nBalance due on the day: ${formatMoney(balance, d.booking.currency)}` : "")
        );
      })
    : ["No sessions booked."];
  return card("orange", title, [lines.join("\n\n")]);
}

export const postScheduleReminder = (title: string, sessions: BookingDetail[]) =>
  postCard("schedule", scheduleCard(title, sessions));

/**
 * Mirrors a booking into the team's tracking sheet (a Lark Base table).
 * Creates the row the first time and updates it afterwards. Returns the
 * record id to store on the booking, or null when Base is not configured.
 *
 * The table needs these columns: Booking ID (text), Client (text),
 * Email (text), Service (text), Team (text), Start (date), End (date),
 * Status (text), Total (number), Paid (number), Balance (number).
 */
export async function syncBookingToBase(d: BookingDetail): Promise<string | null> {
  const { bitableAppToken, bitableTableId } = serverEnv.lark;
  if (!larkAppConfigured() || !bitableAppToken || !bitableTableId) return null;

  const { booking: b } = d;
  const fields = {
    "Booking ID": b.id,
    Client: d.customerName,
    Email: d.customerEmail ?? "",
    Service: serviceLabel(d),
    Team: d.staffNames.join(", "),
    // Requests have no slot yet; leave the date cells empty.
    ...(b.starts_at && b.ends_at
      ? { Start: Date.parse(b.starts_at), End: Date.parse(b.ends_at) }
      : {}),
    Status: b.quote_required ? `${b.status} (quote needed)` : b.status,
    Total: b.total_cents / 100,
    Paid: b.amount_paid_cents / 100,
    Balance: (b.total_cents - b.amount_paid_cents) / 100,
  };
  const base = `/bitable/v1/apps/${bitableAppToken}/tables/${bitableTableId}/records`;

  if (b.lark_record_id) {
    await larkApi("PUT", `${base}/${b.lark_record_id}`, { fields });
    return b.lark_record_id;
  }
  const created = await larkApi<{ record: { record_id: string } }>("POST", base, { fields });
  return created.record.record_id;
}
