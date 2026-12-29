import { describe, expect, it } from "vitest";
import { bookingEmbed } from "@/lib/discord";
import {
  bookingCancelledEmail,
  balanceRequestEmail,
  bookingConfirmedEmail,
  sessionReminderEmail,
  quoteReadyEmail,
  type EmailBooking,
} from "@/lib/email/templates";
import type { BookingDetail } from "@/lib/booking-detail";
import { paymentSummary } from "@/lib/payment-summary";
import { formatPhone, normalizePhone } from "@/lib/phone";
import type { Booking } from "@/lib/types";

describe("phone numbers", () => {
  it("reads US numbers however they are typed", () => {
    for (const s of ["(555) 123-4567", "555.123.4567", "5551234567", "1 555 123 4567", "+1 555-123-4567"]) {
      expect(normalizePhone(s)).toBe("+15551234567");
    }
  });
  it("needs a + for other countries and rejects junk", () => {
    expect(normalizePhone("+44 7700 900123")).toBe("+447700900123");
    expect(normalizePhone("123")).toBeNull();
    expect(normalizePhone("0551234567")).toBeNull();
    expect(normalizePhone("+0123456789")).toBeNull();
  });
  it("formats US numbers for display", () => {
    expect(formatPhone("+15551234567")).toBe("(555) 123-4567");
    expect(formatPhone("+447700900123")).toBe("+447700900123");
    expect(formatPhone(null)).toBe("");
  });
});

const emailBooking = (over: Partial<EmailBooking> = {}): EmailBooking => ({
  customerName: "Dre Coleman",
  service: "Mixing",
  when: null,
  totalCents: 15_000,
  paidCents: 3_000,
  currency: "USD",
  quoteRequired: false,
  payInPerson: false,
  payUrl: "https://studio.test/pay/abc",
  bookingsUrl: "https://studio.test/dashboard",
  ...over,
});

describe("customer emails", () => {
  it("shows the quote, the deposit taken off, and what is left", () => {
    const e = quoteReadyEmail(emailBooking());
    expect(e.subject).toBe("Your quote is ready: Mixing");
    expect(e.text).toContain("Your quote for Mixing is $150.");
    expect(e.text).toContain("Your $30 deposit counts toward it, so $120 is left to pay.");
    expect(e.text).toContain("Remaining balance: $120");
    expect(e.text).toContain("Pay $120: https://studio.test/pay/abc");
  });

  it("escapes anything the customer typed", () => {
    const e = bookingConfirmedEmail(emailBooking({ customerName: "<script>x</script> Lee" }));
    expect(e.html).not.toContain("<script>");
    expect(e.html).toContain("&lt;script&gt;x&lt;/script&gt;");
  });

  it("explains a deposit-only request and a pending quote", () => {
    expect(bookingConfirmedEmail(emailBooking({ service: "Mastering", totalCents: 10_000, paidCents: 5_000 })).text)
      .toContain("The remaining $50 is due once the work is delivered.");
    expect(bookingConfirmedEmail(emailBooking({ quoteRequired: true, totalCents: 3_000 })).text)
      .toContain("We'll email your quote before any work starts.");
  });

  it("doesn't say session twice", () => {
    expect(sessionReminderEmail(emailBooking({ service: "Tracking Session" })).text).toContain(
      "your Tracking Session is",
    );
    expect(sessionReminderEmail(emailBooking({ service: "Photo Shoot" })).text).toContain(
      "your Photo Shoot session is",
    );
  });

  it("links the cancellation policy in the confirmation", () => {
    const e = bookingConfirmedEmail(emailBooking());
    expect(e.html).toContain('href="https://studio.test/terms#3-cancellations"');
    expect(e.text).toContain("Cancellation policy: https://studio.test/terms#3-cancellations");
  });

  it("asks for the balance with a pay link", () => {
    const e = balanceRequestEmail(emailBooking({ service: "Mastering", totalCents: 10_000, paidCents: 5_000 }));
    expect(e.subject).toBe("Your balance is ready to pay: $50");
    expect(e.text).toContain("Pay $50: https://studio.test/pay/abc");
  });
});

const booking = (over: Partial<Booking> = {}): Booking => ({
  id: "b1",
  customer_id: "c1",
  service_id: "s1",
  starts_at: null,
  ends_at: null,
  hours: null,
  quote_required: false,
  status: "confirmed",
  payment_option: "deposit",
  total_cents: 15_000,
  deposit_cents: 3_000,
  amount_paid_cents: 3_000,
  balance_cents: 12_000,
  currency: "USD",
  hold_expires_at: null,
  notes: null,
  confirmed_at: null,
  quoted_at: "2026-12-03T00:00:00Z",
  balance_requested_at: null,
  lark_record_id: null,
  claimed_by: null,
    pay_in_person: false,
    created_by: null,
    files_released_at: null,
    files_released_by: null,
    files_notified_at: null,
    paid_in_person_at: null,
    paid_in_person_by: null,
  claimed_at: null,
  created_at: "2026-12-01T00:00:00Z",
  ...over,
});

describe("payment summary", () => {
  it("takes the deposit off a quote", () => {
    expect(paymentSummary(booking())).toBe("Quote $150 − $30 deposit paid = $120 left to pay");
  });
  it("covers pending quotes, sessions and paid-up bookings", () => {
    expect(paymentSummary(booking({ quote_required: true, quoted_at: null, total_cents: 3_000 }))).toBe(
      "$30 deposit paid · final price by quote",
    );
    expect(paymentSummary(booking({ quoted_at: null, total_cents: 23_000, deposit_cents: 11_500, amount_paid_cents: 11_500 })))
      .toBe("$230 total − $115 deposit paid = $115 left to pay");
    expect(paymentSummary(booking({ amount_paid_cents: 15_000 }))).toBe("Quote $150 · paid in full");
  });
});

describe("Discord embed", () => {
  const detail: BookingDetail = {
    booking: booking({
      starts_at: "2026-12-06T06:30:00Z",
      ends_at: "2026-12-06T09:30:00Z",
      hours: 3,
      quoted_at: null,
      notes: "@everyone bring the 808s",
    }),
    serviceName: "Tracking Session",
    customerName: "Ava Kim",
    customerEmail: "ava@example.com",
    customerPhone: "+15551234567",
    customerNoPromo: false,
    staffNames: [],
    staffIds: [],
    offered: false,
    addonNames: ["Rush mix and master"],
  };

  it("carries name, contact, session type, time and notes", () => {
    const e = bookingEmbed(detail);
    const field = (n: string) => e.fields.find((f) => f.name === n)?.value;
    expect(e.title).toBe("New session booked: Tracking Session");
    expect(field("Client")).toBe("Ava Kim");
    expect(field("Email / phone")).toBe("ava@example.com / (555) 123-4567");
    expect(field("Session type")).toBe("Tracking Session + Rush mix and master (3 hr)");
    expect(field("Requested date/time")).toMatch(/Dec 5, 10:30 PM/);
    expect(field("Notes")).toBe("@everyone bring the 808s");
  });

  it("keeps fields inside Discord's limits", () => {
    const long = bookingEmbed({ ...detail, booking: { ...detail.booking, notes: "x".repeat(5000) } });
    expect(long.fields.every((f) => f.value.length <= 1024)).toBe(true);
  });
});

describe("team alerts on Discord", () => {
  it("turns an alert into an embed with the receipt as the title link", async () => {
    const { alertEmbed } = await import("@/lib/team-alerts");
    const embed = alertEmbed({
      tone: "blue",
      title: "Payment received: $60",
      lines: ["**Client:** Test", "**Paid by:** Card"],
      link: "https://squareup.com/receipt/1",
    });
    expect(embed).toMatchObject({
      title: "Payment received: $60",
      description: "**Client:** Test\n**Paid by:** Card",
      color: 0x2563eb,
      url: "https://squareup.com/receipt/1",
    });
  });

  it("keeps embeds inside Discord's limits", async () => {
    const { alertEmbed } = await import("@/lib/team-alerts");
    const embed = alertEmbed({ tone: "red", title: "x".repeat(300), lines: ["y".repeat(5000)] });
    expect(embed.title).toHaveLength(256);
    expect(embed.description).toHaveLength(4096);
    expect(embed).not.toHaveProperty("url");
  });
});

describe("cancellation email", () => {
  it("names the session, the reason and the refund route when money was paid", () => {
    const e = bookingCancelledEmail(emailBooking({ paidCents: 6000 }), "The engineer is sick.");
    expect(e.subject).toMatch(/^Cancelled: /);
    expect(e.text).toContain("has been cancelled.");
    expect(e.text).toContain("The engineer is sick.");
    expect(e.text).toContain("goes back to the card you paid with");
    expect(e.text).toContain("/terms#3-cancellations");
  });

  it("says nothing was charged when nothing was paid", () => {
    const e = bookingCancelledEmail(emailBooking({ paidCents: 0 }), null);
    expect(e.text).toContain("You haven't been charged.");
    expect(e.text).not.toContain("Paid:");
  });
});

describe("Square receipt line", () => {
  const detailFor = (over: Partial<Booking>, addonNames: string[] = []): BookingDetail => ({
    booking: booking(over),
    serviceName: "Tracking Session",
    customerName: "Test Customer",
    customerEmail: null,
    customerPhone: null,
    customerNoPromo: false,
    staffNames: [],
    staffIds: [],
    offered: false,
    addonNames,
  });

  it("names the service, hours and add-ons, and marks a deposit", async () => {
    const { orderLine } = await import("@/lib/order-line");
    const line = orderLine(
      detailFor({ hours: 2, total_cents: 17000, quote_required: false }, ["Rush mix and master"]),
      8500,
      false,
    );
    expect(line.name).toBe("Tracking Session (2 hr) + Rush mix and master");
    expect(line.variation).toBe("Deposit");
    expect(line.note).toBeTruthy();
  });

  it("tells balance and full payments apart", async () => {
    const { orderLine } = await import("@/lib/order-line");
    const d = detailFor({ total_cents: 100, quote_required: false });
    expect(orderLine(d, 100, false).variation).toBe("Paid in full");
    expect(orderLine(d, 50, true).variation).toBe("Balance");
  });
});

describe("cash bookings paid in person", () => {
  const cash = emailBooking({ when: "Tue, Jan 5 at 2:00 PM", totalCents: 0, paidCents: 0, payInPerson: true });

  it("never asks the client to pay online", () => {
    const confirmed = bookingConfirmedEmail(cash).text;
    expect(confirmed).toContain("Payment is handled in person at the studio.");
    expect(confirmed).not.toMatch(/\$0\.00|Paid in full|left to pay/);

    const reminder = sessionReminderEmail(cash);
    expect(reminder.text).toContain("Payment is handled in person at the studio.");
    expect(reminder.html).not.toContain("/pay/");
  });

  it("says so in the client's bookings list", () => {
    expect(paymentSummary({ ...booking(), pay_in_person: true, total_cents: 0, amount_paid_cents: 0 })).toBe(
      "Pay in person at the studio",
    );
    expect(
      paymentSummary({
        ...booking(),
        pay_in_person: true,
        total_cents: 0,
        amount_paid_cents: 0,
        paid_in_person_at: "2027-01-09T00:00:00Z",
      }),
    ).toBe(
      "Paid in person at the studio",
    );
  });
});
