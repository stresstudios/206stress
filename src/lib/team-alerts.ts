import "server-only";
import { serviceLabel, type BookingDetail } from "./booking-detail";
import { bookingEmbed, postDiscordEmbed } from "./discord";
import { publicEnv, serverEnv } from "./env";
import { postCard, type LarkCard, type LarkChannel } from "./lark/client";
import { card } from "./lark/notify";
import { formatMoney, formatWhen } from "./time";
import { balanceDueCents } from "./types";

/**
 * Team alerts. Each one goes to the Discord channel (DISCORD_WEBHOOK_URL)
 * and, when it is set up, to the matching Lark group.
 */

type Tone = "green" | "orange" | "blue" | "grey" | "turquoise" | "red";

const DISCORD_COLOR: Record<Tone, number> = {
  green: 0x1f5225,
  orange: 0xd97706,
  blue: 0x2563eb,
  grey: 0x6b7280,
  turquoise: 0x0d9488,
  red: 0xdc2626,
};

interface Alert {
  channel: LarkChannel;
  tone: Tone;
  title: string;
  lines: string[];
  /** Square receipt, shown as a button in Lark and a title link in Discord. */
  link?: string;
  /** Replaces the generic Discord embed, e.g. the new-booking layout. */
  discordEmbed?: object;
}

const clip = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s;

/** The Discord version of an alert. Exported for tests. */
export const alertEmbed = (
  a: Pick<Alert, "tone" | "title" | "lines" | "link">,
) => ({
  title: clip(a.title, 256),
  description: clip(a.lines.join("\n"), 4096),
  color: DISCORD_COLOR[a.tone],
  ...(a.link ? { url: a.link } : {}),
  timestamp: new Date().toISOString(),
});

const larkConfigured = (channel: LarkChannel) =>
  Boolean(
    process.env[`LARK_${channel.toUpperCase()}_WEBHOOK_URL`] ||
    process.env.LARK_BOOKINGS_WEBHOOK_URL,
  );

/**
 * Sends an alert everywhere that is set up. One channel failing doesn't stop
 * the other; the first failure is thrown afterwards so callers can log it.
 * Returns false when no channel is set up.
 */
async function send(a: Alert): Promise<boolean> {
  const tasks: Promise<unknown>[] = [];
  if (serverEnv.discordWebhookUrl) {
    tasks.push(postDiscordEmbed(a.discordEmbed ?? alertEmbed(a)));
  }
  if (larkConfigured(a.channel)) {
    tasks.push(postCard(a.channel, card(a.tone, a.title, a.lines, a.link)));
  }
  if (!tasks.length) {
    console.warn(
      `[alerts] no Discord or Lark webhook set up; "${a.title}" skipped`,
    );
    return false;
  }
  const results = await Promise.allSettled(tasks);
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  return true;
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
  if (b.pay_in_person)
    return b.paid_in_person_at
      ? "**Paid:** in person at the studio"
      : "**Paid:** not yet, paying in person at the studio";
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
  return send({
    channel: "bookings",
    tone: isRequest ? "orange" : "green",
    title: isRequest
      ? b.quote_required
        ? "New request: quote needed"
        : "New request: needs scheduling"
      : "Booking confirmed",
    lines: [
      ...sessionLines(d),
      paidLine(b),
      ...(b.notes
        ? [`**${isRequest ? "Project details" : "Notes"}:** ${b.notes}`]
        : []),
    ],
    discordEmbed: bookingEmbed(d),
  });
}

export interface ReceiptInput {
  amountCents: number;
  currency: string;
  receiptUrl: string | null;
  /** "Square payment abc123", or "Cash, marked paid by Sam". */
  source: string;
  note?: string | null;
}

/** A payment came in. `balance` marks money paid after confirmation. */
export function notifyPaymentReceipt(
  d: BookingDetail,
  payment: ReceiptInput,
  balance = false,
) {
  const { booking: b } = d;
  const kind = balance
    ? "Balance payment"
    : b.quote_required ||
        (b.payment_option === "deposit" && b.amount_paid_cents < b.total_cents)
      ? "Deposit"
      : "Payment";
  return send({
    channel: "finance",
    tone: "blue",
    title: `${kind} received: ${formatMoney(payment.amountCents, payment.currency)}`,
    lines: [
      `**Client:** ${d.customerName}`,
      `**Service:** ${serviceLabel(d)}`,
      `**Session:** ${formatWhen(b, publicEnv.studioTimezone)}`,
      paidLine(b),
      `**Paid by:** ${payment.source}`,
      ...(payment.note ? [`**Note:** ${payment.note}`] : []),
    ],
    link: payment.receiptUrl ?? undefined,
  });
}

/** Staff marked a cash booking paid at the studio (and maybe done). */
export function notifyPaidInPerson(
  d: BookingDetail,
  amountCents: number,
  method: string,
  by: string,
  completed: boolean,
) {
  const b = d.booking;
  return send({
    channel: "finance",
    tone: "green",
    title:
      amountCents > 0
        ? `Paid at the studio: ${formatMoney(amountCents, b.currency)}`
        : "Cash booking marked paid",
    lines: [
      `**Client:** ${d.customerName}`,
      `**Service:** ${serviceLabel(d)}`,
      `**Session:** ${formatWhen(b, publicEnv.studioTimezone)}`,
      `**Paid by:** ${method}, marked paid by ${by}${completed ? " (and marked done)" : ""}`,
      "Final files are now unlocked for the client.",
    ],
  });
}

/** A payment staff marked by mistake was taken back off the booking. */
export function notifyPaymentVoided(
  d: BookingDetail,
  amountCents: number,
  by: string,
) {
  return send({
    channel: "finance",
    tone: "grey",
    title: `Payment removed: ${formatMoney(amountCents, d.booking.currency)}`,
    lines: [
      `**Client:** ${d.customerName}`,
      `**Service:** ${serviceLabel(d)}`,
      paidLine(d.booking),
      `**Removed by:** ${by}`,
    ],
  });
}

/** The final price of quote-priced work was set, so a balance is now due. */
export function notifyQuoteSet(d: BookingDetail, by: string) {
  return send({
    channel: "finance",
    tone: "turquoise",
    title: `Quote set: ${formatMoney(d.booking.total_cents, d.booking.currency)}`,
    lines: [
      `**Client:** ${d.customerName}${d.customerEmail ? ` (${d.customerEmail})` : ""}`,
      `**Service:** ${serviceLabel(d)}`,
      paidLine(d.booking),
      `**Set by:** ${by}`,
      "The client can now pay the balance from My bookings.",
    ],
  });
}

/** Money arrived for a booking that can no longer be honoured. */
export function notifyPaymentConflict(
  d: BookingDetail,
  squarePaymentId: string,
  amountCents: number,
) {
  return send({
    channel: "finance",
    tone: "red",
    title: "Action needed: refund required",
    lines: [
      `A payment of **${formatMoney(amountCents, d.booking.currency)}** arrived for a booking that is ${d.booking.status} (slot no longer available).`,
      ...sessionLines(d),
      `**Square payment:** ${squarePaymentId}`,
      "Refund it in the Square Dashboard, or rebook the client manually.",
    ],
  });
}

/** Staff cancelled a booking. Refunds are made in Square by hand. */
export function notifyBookingCancelled(
  d: BookingDetail,
  by: string,
  reason: string | null,
) {
  const { booking: b } = d;
  return send({
    channel: "bookings",
    tone: "grey",
    title: `Booking cancelled: ${serviceLabel(d)}`,
    lines: [
      ...sessionLines(d),
      `**Cancelled by:** ${by}`,
      ...(reason ? [`**Reason:** ${reason}`] : []),
      b.amount_paid_cents > 0
        ? `**Paid:** ${formatMoney(b.amount_paid_cents, b.currency)}. Refund anything owed in the Square Dashboard.`
        : "**Paid:** nothing",
    ],
  });
}

/** Someone offered their session to the rest of the team. */
export function notifySessionOffered(d: BookingDetail, by: string) {
  return send({
    channel: "bookings",
    tone: "blue",
    title: `Up for grabs: ${serviceLabel(d)}`,
    lines: [
      ...sessionLines(d),
      `**Offered by:** ${by}`,
      `Free then? Take it from ${serverEnv.appUrl}/dashboard.`,
    ],
  });
}

/** An offered session changed hands. */
export function notifySessionTaken(d: BookingDetail, from: string, to: string) {
  return send({
    channel: "bookings",
    tone: "green",
    title: `Session taken: ${serviceLabel(d)}`,
    lines: [...sessionLines(d), `**Handed over:** ${from} → ${to}`],
  });
}

/** Someone on the team claimed a paid request, or let it go again. */
export function notifyRequestClaim(
  d: BookingDetail,
  by: string,
  released: boolean,
) {
  return send({
    channel: "bookings",
    tone: released ? "orange" : "green",
    title: released
      ? `Request open again: ${serviceLabel(d)}`
      : `Request claimed: ${serviceLabel(d)}`,
    lines: [
      `**Client:** ${d.customerName}${d.customerEmail ? ` (${d.customerEmail})` : ""}`,
      `**Service:** ${serviceLabel(d)}`,
      released
        ? `**Released by:** ${by}. Claim it from ${serverEnv.appUrl}/dashboard.`
        : `**Claimed by:** ${by}`,
    ],
  });
}

/** An admin changed what a client still owes. */
export function notifyPriceChanged(
  d: BookingDetail,
  previousBalanceCents: number,
  by: string,
) {
  const { booking: b } = d;
  return send({
    channel: "finance",
    tone: "turquoise",
    title: `Balance changed: ${formatMoney(previousBalanceCents, b.currency)} → ${formatMoney(b.balance_cents, b.currency)}`,
    lines: [
      `**Client:** ${d.customerName}${d.customerEmail ? ` (${d.customerEmail})` : ""}`,
      `**Service:** ${serviceLabel(d)}`,
      `**When:** ${formatWhen(b, publicEnv.studioTimezone)}`,
      paidLine(b),
      `**Changed by:** ${by}`,
    ],
  });
}

/** A client's final files just unlocked. */
export function notifyFilesReady(d: BookingDetail, finals: number) {
  return send({
    channel: "bookings",
    tone: "green",
    title: `Files delivered: ${serviceLabel(d)}`,
    lines: [
      `**Client:** ${d.customerName}${d.customerEmail ? ` (${d.customerEmail})` : ""}`,
      `**Service:** ${serviceLabel(d)}`,
      `**Finals unlocked:** ${finals} file${finals === 1 ? "" : "s"}`,
      d.booking.pay_in_person
        ? "Released by an admin (cash booking)."
        : "Paid in full.",
    ],
  });
}

/** A client uploaded stems or reference files to their booking. */
export function notifyClientUpload(
  d: BookingDetail,
  fileName: string,
  bytes: number,
) {
  return send({
    channel: "bookings",
    tone: "blue",
    title: `Client upload: ${serviceLabel(d)}`,
    lines: [
      `**Client:** ${d.customerName}${d.customerEmail ? ` (${d.customerEmail})` : ""}`,
      `**File:** ${fileName} (${(bytes / 1e6).toFixed(1)} MB)`,
      `Download it from ${serverEnv.appUrl}/admin/bookings/${d.booking.id}/files.`,
    ],
  });
}

/** A client sent a link to their files instead of uploading. */
export function notifyClientLink(
  d: BookingDetail,
  url: string,
  label: string | null,
) {
  return send({
    channel: "bookings",
    tone: "blue",
    title: `Client sent a link: ${serviceLabel(d)}`,
    lines: [
      `**Client:** ${d.customerName}${d.customerEmail ? ` (${d.customerEmail})` : ""}`,
      `**Link:** ${url}${label ? ` (${label})` : ""}`,
      `See it at ${serverEnv.appUrl}/admin/bookings/${d.booking.id}/files.`,
    ],
  });
}

function scheduleLines(sessions: BookingDetail[]): string[] {
  const lines = sessions.length
    ? sessions.map((d) => {
        const balance = balanceDueCents(d.booking);
        return (
          `**${formatWhen(d.booking, publicEnv.studioTimezone)}**\n` +
          `${serviceLabel(d)} with ${d.customerName}\n` +
          `Team: ${d.staffNames.join(", ") || "unassigned"}` +
          (balance
            ? `\nBalance due on the day: ${formatMoney(balance, d.booking.currency)}`
            : "")
        );
      })
    : ["No sessions booked."];
  return [lines.join("\n\n")];
}

/** The schedule as a Lark card, used to reply to "schedule" in Lark. */
export const scheduleCard = (
  title: string,
  sessions: BookingDetail[],
): LarkCard => card("orange", title, scheduleLines(sessions));

/** The daily "tomorrow's sessions" post. */
export const postScheduleReminder = (
  title: string,
  sessions: BookingDetail[],
) =>
  send({
    channel: "schedule",
    tone: "orange",
    title,
    lines: scheduleLines(sessions),
  });

/** A distribution release moved (submitted, approved...). */
export function notifyDistro(a: {
  tone: Tone;
  title: string;
  lines: string[];
  link?: string;
}) {
  return send({ channel: "bookings", ...a });
}
