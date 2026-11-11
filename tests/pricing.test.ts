import { describe, expect, it } from "vitest";
import { hourOptions, priceFor, priceLabel } from "@/lib/pricing";
import type { Service } from "@/lib/types";

const base: Service = {
  id: "s",
  name: "Service",
  description: null,
  pricing: "flat",
  scheduling: "slot",
  price_cents: 0,
  min_hours: 1,
  max_hours: 8,
  duration_minutes: 60,
  deposit_percent: 50,
  fixed_deposit_cents: null,
  details: [],
  buffer_minutes: 0,
  is_active: true,
  sort_order: 0,
};

describe("2026 price list maths", () => {
  it("tracking: $60/hr with a 2 hour minimum and 50% deposit", () => {
    const tracking: Service = { ...base, pricing: "hourly", price_cents: 6000, min_hours: 2 };
    expect(priceLabel(tracking)).toEqual({ price: "$60/hr", note: "2 hr minimum" });
    expect(hourOptions(tracking)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(priceFor(tracking)).toMatchObject({ totalCents: 12000, depositCents: 6000 });
    expect(priceFor(tracking, 3)).toMatchObject({ totalCents: 18000, depositCents: 9000, canPayDeposit: true });
  });

  it("mastering: $100 flat, paid in full", () => {
    const mastering: Service = { ...base, scheduling: "request", price_cents: 10000, deposit_percent: 100 };
    expect(priceLabel(mastering)).toEqual({ price: "$100", note: "Flat rate" });
    expect(priceFor(mastering)).toMatchObject({ totalCents: 10000, depositCents: 10000, canPayDeposit: false });
  });

  it("mixing: $30 deposit, final price by quote", () => {
    const mixing: Service = { ...base, pricing: "quote", scheduling: "request", fixed_deposit_cents: 3000 };
    expect(priceLabel(mixing)).toEqual({ price: "$30 deposit", note: "Final price by quote" });
    expect(priceFor(mixing)).toMatchObject({ totalCents: 3000, depositCents: 3000, quoteRequired: true });
  });
});
