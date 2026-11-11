import "server-only";
import { publicEnv, serverEnv } from "../env";
import { formatMoney, formatRange } from "../time";
import type { Booking, Payment } from "../types";
import { larkApi, larkAppConfigured, postCard, type LarkCard } from "./client";

export interface BookingDetail {
  booking: Booking;
  serviceName: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  staffNames: string[];
}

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
    `**Service:** ${d.serviceName}`,
    `**When:** ${formatRange(b.starts_at, b.ends_at, publicEnv.studioTimezone)}`,
    `**Client:** ${d.customerName}${d.customerEmail ? ` (${d.customerEmail})` : ""}`,
    ...(d.customerPhone ? [`**Phone:** ${d.customerPhone}`] : []),
    `**Team:** ${d.staffNames.join(", ") || "unassigned"}`,
  ];
}

export function notifyBookingConfirmed(d: BookingDetail) {
  const { booking: b } = d;
  const balance = Math.max(b.total_cents - b.amount_paid_cents, 0);
  return postCard(
    "bookings",
    card("green", "Booking confirmed", [
      ...sessionLines(d),
      `**Paid:** ${formatMoney(b.amount_paid_cents, b.currency)} of ${formatMoney(b.total_cents, b.currency)}` +
        (balance ? ` (balance due ${formatMoney(balance, b.currency)})` : " (paid in full)"),
      ...(b.notes ? [`**Notes:** ${b.notes}`] : []),
    ]),
  );
}

export function notifyPaymentReceipt(d: BookingDetail, payment: Pick<Payment, "amount_cents" | "currency" | "receipt_url" | "square_payment_id">) {
  const { booking: b } = d;
  const kind = b.payment_option === "deposit" && b.amount_paid_cents < b.total_cents ? "Deposit" : "Payment";
  return postCard(
    "finance",
    card(
      "blue",
      `${kind} received: ${formatMoney(payment.amount_cents, payment.currency)}`,
      [
        `**Client:** ${d.customerName}`,
        `**Service:** ${d.serviceName}`,
        `**Session:** ${formatRange(b.starts_at, b.ends_at, publicEnv.studioTimezone)}`,
        `**Total paid:** ${formatMoney(b.amount_paid_cents, b.currency)} of ${formatMoney(b.total_cents, b.currency)}`,
        `**Square payment:** ${payment.square_payment_id}`,
      ],
      payment.receipt_url ?? undefined,
    ),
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
        const balance = Math.max(d.booking.total_cents - d.booking.amount_paid_cents, 0);
        return (
          `**${formatRange(d.booking.starts_at, d.booking.ends_at, publicEnv.studioTimezone)}**\n` +
          `${d.serviceName} with ${d.customerName}\n` +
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
    Service: d.serviceName,
    Team: d.staffNames.join(", "),
    Start: Date.parse(b.starts_at),
    End: Date.parse(b.ends_at),
    Status: b.status,
    Total: b.total_cents / 100,
    Paid: b.amount_paid_cents / 100,
    Balance: Math.max(b.total_cents - b.amount_paid_cents, 0) / 100,
  };
  const base = `/bitable/v1/apps/${bitableAppToken}/tables/${bitableTableId}/records`;

  if (b.lark_record_id) {
    await larkApi("PUT", `${base}/${b.lark_record_id}`, { fields });
    return b.lark_record_id;
  }
  const created = await larkApi<{ record: { record_id: string } }>("POST", base, { fields });
  return created.record.record_id;
}
