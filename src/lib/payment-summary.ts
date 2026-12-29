import { formatMoney } from "./time";
import { balanceDueCents, type Booking } from "./types";

type Fields = Pick<
  Booking,
  | "status"
  | "pay_in_person"
  | "quote_required"
  | "quoted_at"
  | "total_cents"
  | "deposit_cents"
  | "amount_paid_cents"
  | "currency"
> & { paid_in_person_at?: string | null };

/**
 * One line telling a customer where their money stands, e.g.
 * "Quote $150 − $30 deposit paid = $120 left to pay".
 */
export function paymentSummary(b: Fields): string {
  const m = (c: number) => formatMoney(c, b.currency);
  if (b.pay_in_person) {
    const how = b.paid_in_person_at ? "paid" : "pay";
    return b.total_cents > 0
      ? `${m(b.total_cents)} · ${how} in person at the studio`
      : `${how === "paid" ? "Paid" : "Pay"} in person at the studio`;
  }
  if (b.quote_required)
    return `${m(b.amount_paid_cents)} deposit paid · final price by quote`;
  const left = balanceDueCents(b);
  const paid =
    b.amount_paid_cents === b.deposit_cents
      ? `${m(b.amount_paid_cents)} deposit paid`
      : `${m(b.amount_paid_cents)} paid`;
  if (b.quoted_at) {
    return left
      ? `Quote ${m(b.total_cents)} − ${paid} = ${m(left)} left to pay`
      : `Quote ${m(b.total_cents)} · paid in full`;
  }
  return left
    ? `${m(b.total_cents)} total − ${paid} = ${m(left)} left to pay`
    : `${m(b.total_cents)} · paid in full`;
}
