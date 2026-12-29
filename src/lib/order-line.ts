import { serviceLabel, type BookingDetail } from "./booking-detail";
import { publicEnv } from "./env";
import type { OrderLine } from "./square";
import { formatWhen } from "./time";

/**
 * How a charge reads on the Square receipt, e.g. "Tracking Session (2 hr)"
 * with "Deposit" underneath and the session time as the item note.
 */
export function orderLine(
  d: BookingDetail,
  amountCents: number,
  isBalance: boolean,
): OrderLine {
  const b = d.booking;
  const variation = isBalance
    ? "Balance"
    : b.quote_required
      ? "Deposit (final price by quote)"
      : amountCents < b.total_cents
        ? "Deposit"
        : "Paid in full";
  return {
    name: `${d.serviceName}${b.hours ? ` (${b.hours} hr)` : ""}${
      d.addonNames.length ? ` + ${d.addonNames.join(", ")}` : ""
    }`,
    variation,
    note: b.starts_at
      ? formatWhen(b, publicEnv.studioTimezone)
      : `${serviceLabel(d)} request`,
  };
}
