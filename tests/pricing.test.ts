import { describe, expect, it } from "vitest";
import { HOURS_SANITY_CAP, maxHoursFor, priceFor, priceLabel } from "@/lib/pricing";
import type { Service } from "@/lib/types";

const base: Service = {
  id: "s",
  name: "Service",
  description: null,
  pricing: "flat",
  scheduling: "slot",
  price_cents: 0,
  min_hours: 1,
  max_hours: null,
  duration_minutes: 60,
  deposit_percent: 50,
  fixed_deposit_cents: null,
  allow_pay_in_full: true,
  details: [],
  buffer_minutes: 0,
  is_active: true,
  sort_order: 0,
  needs_client_files: false,
};

describe("2026 price list maths", () => {
  const tracking: Service = { ...base, pricing: "hourly", price_cents: 6000, min_hours: 2 };

  it("tracking: $60/hr with a 2 hour minimum and 50% deposit", () => {
    expect(priceLabel(tracking)).toEqual({ price: "$60/hr", note: "2 hr minimum" });
    expect(priceFor(tracking)).toMatchObject({ totalCents: 12000, depositCents: 6000 });
    expect(priceFor(tracking, 3)).toMatchObject({ totalCents: 18000, depositCents: 9000, canChoose: true });
  });

  it("adds the $50 rush mix and master to the total and the deposit", () => {
    expect(priceFor(tracking, 3, [{ price_cents: 5000 }])).toMatchObject({
      totalCents: 23000,
      depositCents: 11500,
    });
  });

  it("has no session cap unless an admin sets one", () => {
    expect(maxHoursFor(tracking)).toBe(HOURS_SANITY_CAP);
    expect(maxHoursFor({ ...tracking, max_hours: 6 })).toBe(6);
  });

  it("mastering: $100 flat, deposit now and the balance after delivery", () => {
    const mastering: Service = { ...base, scheduling: "request", price_cents: 10000, allow_pay_in_full: false };
    expect(priceLabel(mastering)).toEqual({ price: "$100", note: "Flat rate" });
    expect(priceFor(mastering)).toMatchObject({
      totalCents: 10000,
      depositCents: 5000,
      canPayDeposit: true,
      canChoose: false,
    });
  });

  it("mixing: $30 deposit, final price by quote", () => {
    const mixing: Service = { ...base, pricing: "quote", scheduling: "request", fixed_deposit_cents: 3000 };
    expect(priceLabel(mixing)).toEqual({ price: "$30 deposit", note: "Final price by quote" });
    expect(priceFor(mixing)).toMatchObject({ totalCents: 3000, depositCents: 3000, quoteRequired: true });
  });
});
