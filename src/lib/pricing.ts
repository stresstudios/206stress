import { formatMoney } from "./time";
import type { Service, ServiceAddon } from "./types";

/**
 * Upper bound on session length accepted by the API when a service has no
 * cap of its own. Not a business rule, only a guard against absurd input.
 */
export const HOURS_SANITY_CAP = 168;

/** Longest session a customer may pick for this service. */
export const maxHoursFor = (service: Service) =>
  service.max_hours ?? HOURS_SANITY_CAP;

/**
 * Client-side mirror of the price maths in the `create_booking_hold` SQL
 * function. Used for display only: the amount actually charged always comes
 * from the database.
 */
export function priceFor(
  service: Service,
  hours?: number,
  addons: Pick<ServiceAddon, "price_cents">[] = [],
) {
  const quoteRequired = service.pricing === "quote";
  const baseCents = quoteRequired
    ? (service.fixed_deposit_cents ?? 0)
    : service.pricing === "hourly"
      ? service.price_cents * (hours ?? service.min_hours)
      : service.price_cents;
  const totalCents =
    baseCents + addons.reduce((sum, a) => sum + a.price_cents, 0);
  const depositCents = Math.min(
    totalCents,
    service.fixed_deposit_cents ??
      Math.ceil((totalCents * service.deposit_percent) / 100),
  );
  const canPayDeposit = depositCents < totalCents;
  return {
    totalCents,
    depositCents,
    quoteRequired,
    canPayDeposit,
    /** Whether the customer gets to choose between deposit and paying in full. */
    canChoose: canPayDeposit && !quoteRequired && service.allow_pay_in_full,
  };
}

/** Headline price as customers read it on the price list. */
export function priceLabel(service: Service): {
  price: string;
  note: string | null;
} {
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
