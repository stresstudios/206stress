import { describe, expect, it } from "vitest";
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
