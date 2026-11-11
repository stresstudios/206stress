import { formatMoney } from "./time";
import type { Service } from "./types";

/**
 * Client-side mirror of the price maths in the `create_booking_hold` SQL
 * function. Used for display only: the amount actually charged always comes
 * from the database.
 */
export function priceFor(service: Service, hours?: number) {
  const quoteRequired = service.pricing === "quote";
  const totalCents = quoteRequired
    ? (service.fixed_deposit_cents ?? 0)
    : service.pricing === "hourly"
      ? service.price_cents * (hours ?? service.min_hours)
      : service.price_cents;
  const depositCents = Math.min(
    totalCents,
    service.fixed_deposit_cents ?? Math.ceil((totalCents * service.deposit_percent) / 100),
  );
  return { totalCents, depositCents, quoteRequired, canPayDeposit: depositCents < totalCents };
}

/** Headline price as customers read it on the price list. */
export function priceLabel(service: Service): { price: string; note: string | null } {
  switch (service.pricing) {
    case "hourly":
      return {
        price: `${formatMoney(service.price_cents)}/hr`,
        note: service.min_hours > 1 ? `${service.min_hours} hr minimum` : null,
      };
    case "quote":
      return {
        price: `${formatMoney(service.fixed_deposit_cents ?? 0)} deposit`,
        note: "Final price by quote",
      };
    default:
      return { price: formatMoney(service.price_cents), note: "Flat rate" };
  }
}

export function hourOptions(service: Service): number[] {
  const out: number[] = [];
  for (let h = service.min_hours; h <= service.max_hours; h++) out.push(h);
  return out;
}
