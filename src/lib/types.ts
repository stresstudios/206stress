export type UserRole = "customer" | "employee" | "admin";
export type BookingStatus = "pending_payment" | "confirmed" | "completed" | "cancelled" | "expired";
export type PaymentOption = "deposit" | "full";
export type PaymentStatus = "pending" | "completed" | "failed" | "cancelled";

export interface Profile {
  id: string;
  role: UserRole;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  is_active: boolean;
}

export type ServicePricing = "hourly" | "flat" | "quote";
export type ServiceScheduling = "slot" | "request";

export interface Service {
  id: string;
  name: string;
  description: string | null;
  /** hourly: rate per hour. flat: whole price. quote: unused. */
  pricing: ServicePricing;
  /** slot: booked on the team calendar. request: arranged after payment. */
  scheduling: ServiceScheduling;
  price_cents: number;
  min_hours: number;
  /** Longest bookable session in hours; null means no cap. */
  max_hours: number | null;
  /** Session length for flat-priced slot services. */
  duration_minutes: number;
  deposit_percent: number;
  fixed_deposit_cents: number | null;
  /** False when only the deposit is taken online (balance after delivery). */
  allow_pay_in_full: boolean;
  details: string[];
  buffer_minutes: number;
  is_active: boolean;
  sort_order: number;
}

/** An optional paid extra chosen at checkout, e.g. rush mix and master. */
export interface ServiceAddon {
  id: string;
  service_id: string;
  name: string;
  description: string | null;
  price_cents: number;
  sort_order: number;
}

export interface Booking {
  id: string;
  customer_id: string;
  service_id: string;
  /** Null for request-type services, which have no calendar slot. */
  starts_at: string | null;
  ends_at: string | null;
  hours: number | null;
  /** True when only a deposit is known and the final price is to be quoted. */
  quote_required: boolean;
  status: BookingStatus;
  payment_option: PaymentOption;
  total_cents: number;
  deposit_cents: number;
  amount_paid_cents: number;
  currency: string;
  hold_expires_at: string | null;
  notes: string | null;
  confirmed_at: string | null;
  lark_record_id: string | null;
  created_at: string;
}

export interface Payment {
  id: string;
  booking_id: string;
  square_payment_id: string;
  amount_cents: number;
  currency: string;
  status: PaymentStatus;
  receipt_url: string | null;
}

export interface CalendarConnection {
  staff_id: string;
  google_email: string;
  calendar_ids: string[];
  refresh_token_enc: string;
  access_token_enc: string | null;
  access_token_expires_at: string | null;
  is_active: boolean;
  last_error: string | null;
}

/** What a booking must have received to be confirmed. */
export function amountRequiredCents(
  b: Pick<Booking, "payment_option" | "deposit_cents" | "total_cents">,
): number {
  return b.payment_option === "deposit" ? b.deposit_cents : b.total_cents;
}
