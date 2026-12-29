import { describe, expect, it } from "vitest";
import { paymentSummary } from "@/lib/payment-summary";
import { balanceDueCents, canPayBalance } from "@/lib/types";

const booking = (over: Partial<Parameters<typeof canPayBalance>[0]> = {}) => ({
  status: "confirmed" as const,
  quote_required: false,
  total_cents: 10_000,
  amount_paid_cents: 5_000,
  ...over,
});

describe("balances", () => {
  it("is the total less what has been paid", () => {
    expect(balanceDueCents(booking())).toBe(5_000);
    expect(canPayBalance(booking())).toBe(true);
  });

  it("is nothing once paid in full, or overpaid", () => {
    expect(balanceDueCents(booking({ amount_paid_cents: 10_000 }))).toBe(0);
    expect(balanceDueCents(booking({ amount_paid_cents: 12_000 }))).toBe(0);
    expect(canPayBalance(booking({ amount_paid_cents: 10_000 }))).toBe(false);
  });

  it("waits for the final price on quoted work", () => {
    const quote = booking({ quote_required: true, total_cents: 3_000, amount_paid_cents: 3_000 });
    expect(balanceDueCents(quote)).toBe(0);
    expect(canPayBalance(quote)).toBe(false);
    // Once staff set the price, the rest of it is due.
    expect(balanceDueCents({ ...quote, quote_required: false, total_cents: 15_000 })).toBe(12_000);
  });

  it("is only payable on confirmed or completed bookings", () => {
    expect(canPayBalance(booking({ status: "completed" }))).toBe(true);
    for (const status of ["pending_payment", "cancelled", "expired"] as const) {
      expect(canPayBalance(booking({ status }))).toBe(false);
    }
  });
});

describe("cash bookings", () => {
  it("are never offered online payment, whatever is owed", () => {
    expect(canPayBalance({ ...booking(), pay_in_person: true })).toBe(false);
    expect(canPayBalance({ ...booking(), pay_in_person: false })).toBe(true);
  });
});

describe("cash booking wording", () => {
  const cash = {
    status: "confirmed" as const,
    pay_in_person: true,
    quote_required: false,
    quoted_at: null,
    total_cents: 10_000,
    deposit_cents: 0,
    amount_paid_cents: 0,
    currency: "USD",
  };
  it("says pay at the studio until marked paid, then paid", () => {
    expect(paymentSummary(cash)).toBe("$100 · pay in person at the studio");
    expect(paymentSummary({ ...cash, paid_in_person_at: "2027-01-09T00:00:00Z" })).toBe(
      "$100 · paid in person at the studio",
    );
    expect(paymentSummary({ ...cash, total_cents: 0 })).toBe("Pay in person at the studio");
  });
});
