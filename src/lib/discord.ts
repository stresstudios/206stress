import "server-only";
import { publicEnv, serverEnv } from "./env";
import { serviceLabel, type BookingDetail } from "./lark/notify";
import { formatPhone } from "./phone";
import { formatMoney, formatWhen } from "./time";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The embed posted for a new booking or request. Exported for tests. */
export function bookingEmbed(d: BookingDetail) {
  const b = d.booking;
  const contact =
    [d.customerEmail, formatPhone(d.customerPhone)].filter(Boolean).join(" / ") || "Not given";
  return {
    title: clip(`${b.starts_at ? "New session booked" : "New request"}: ${d.serviceName}`, 256),
    color: 0x1f5225,
    fields: [
      { name: "Client", value: clip(d.customerName, 1024), inline: true },
      { name: "Email / phone", value: clip(contact, 1024), inline: true },
      {
        name: "Session type",
        value: clip(serviceLabel(d) + (b.hours ? ` (${b.hours} hr)` : ""), 1024),
      },
      { name: "Requested date/time", value: formatWhen(b, publicEnv.studioTimezone) },
      { name: "Notes", value: clip(b.notes?.trim() || "None", 1024) },
      {
        name: "Paid",
        value: b.quote_required
          ? `${formatMoney(b.amount_paid_cents, b.currency)} deposit (quote needed)`
          : `${formatMoney(b.amount_paid_cents, b.currency)} of ${formatMoney(b.total_cents, b.currency)}`,
      },
    ],
    footer: { text: `Booking ${b.id}` },
    timestamp: new Date().toISOString(),
  };
}

/** Sample booking embed for the admin "Send test message" button. */
export function testEmbed() {
  return {
    title: "[Test] New session booked: Tracking Session",
    description: "This is a test from the admin page. No booking was made.",
    color: 0x1f5225,
    fields: [
      { name: "Client", value: "Test Customer", inline: true },
      { name: "Email / phone", value: "test@example.com / (555) 123-4567", inline: true },
      { name: "Session type", value: "Tracking Session (2 hr)" },
      { name: "Requested date/time", value: "Sample time" },
      { name: "Notes", value: "Sample notes from the client." },
      { name: "Paid", value: "$60 of $120" },
    ],
    footer: { text: "Test message" },
    timestamp: new Date().toISOString(),
  };
}

async function postToDiscord(url: string, embed: object): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Discord webhook failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
}

/** Posts the sample embed. Returns false when no webhook is configured. */
export async function sendDiscordTest(): Promise<boolean> {
  const url = serverEnv.discordWebhookUrl;
  if (!url) return false;
  await postToDiscord(url, testEmbed());
  return true;
}

/**
 * Posts a new booking to the Discord channel behind DISCORD_WEBHOOK_URL.
 * Runs on the server only; the URL is never sent to the browser. Mentions
 * are disabled so text a client types (e.g. "@everyone" in the notes)
 * cannot ping the server. Returns false when no webhook is configured.
 */
export async function notifyDiscordBooking(d: BookingDetail): Promise<boolean> {
  const url = serverEnv.discordWebhookUrl;
  if (!url) return false;
  await postToDiscord(url, bookingEmbed(d));
  return true;
}
