export type UserRole = "customer" | "employee" | "admin";
export type BookingStatus =
  "pending_payment" | "confirmed" | "completed" | "cancelled" | "expired";
export type PaymentOption = "deposit" | "full";
export type PaymentStatus = "pending" | "completed" | "failed" | "cancelled";
/** How money arrived: online through Square, or recorded by staff. */
export type PaymentMethod =
  "square" | "cash" | "card_in_person" | "transfer" | "other";

export const MANUAL_METHOD_LABEL: Record<
  Exclude<PaymentMethod, "square">,
  string
> = {
  cash: "Cash",
  card_in_person: "Card at the studio",
  transfer: "Bank transfer / app",
  other: "Other",
};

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
  /** The client must send their material (an upload or a link), e.g. mixing. */
  needs_client_files: boolean;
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
  /** total_cents - amount_paid_cents, kept by Postgres. */
  balance_cents: number;
  currency: string;
  hold_expires_at: string | null;
  notes: string | null;
  confirmed_at: string | null;
  /** When staff set the final price on quote-priced work. */
  quoted_at: string | null;
  /** When staff last emailed the client a payment request. */
  balance_requested_at: string | null;
  lark_record_id: string | null;
  /** Requests only: the team member who claimed the work. */
  claimed_by: string | null;
  /** Cash booking added by an admin: paid and invoiced in person. */
  pay_in_person: boolean;
  created_by: string | null;
  /** Cash bookings: when an admin released the final files. */
  files_released_at: string | null;
  files_released_by: string | null;
  files_notified_at: string | null;
  /** Cash bookings: when staff marked it paid at the studio. */
  paid_in_person_at: string | null;
  paid_in_person_by: string | null;
  claimed_at: string | null;
  created_at: string;
}

export interface Payment {
  id: string;
  booking_id: string;
  /** Null for payments recorded by staff. */
  square_payment_id: string | null;
  amount_cents: number;
  currency: string;
  status: PaymentStatus;
  method: PaymentMethod;
  recorded_by: string | null;
  note: string | null;
  receipt_url: string | null;
  created_at: string;
}

export interface CalendarConnection {
  id: string;
  user_id: string;
  google_email: string;
  calendar_ids: string[];
  /** Google granted free/busy access (only staff are asked for it). */
  can_check: boolean;
  /** Staff only: busy times on this calendar block bookings. */
  check_conflicts: boolean;
  /** Confirmed sessions are added to this calendar. */
  add_sessions: boolean;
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

type BalanceFields = Pick<
  Booking,
  "status" | "quote_required" | "total_cents" | "amount_paid_cents"
>;

/**
 * What is still owed. Zero while a quote is pending, because the final price
 * is not known yet.
 */
export function balanceDueCents(b: BalanceFields): number {
  return b.quote_required
    ? 0
    : Math.max(b.total_cents - b.amount_paid_cents, 0);
}

/** A confirmed booking with something left to pay can be paid off online. */
export function canPayBalance(
  b: BalanceFields & { pay_in_person?: boolean },
): boolean {
  // Cash bookings are settled at the studio, never online.
  return (
    !b.pay_in_person &&
    (b.status === "confirmed" || b.status === "completed") &&
    balanceDueCents(b) > 0
  );
}

export type FileKind = "preview" | "final" | "client";

/** A link a client sent instead of uploading (Drive, Dropbox, WeTransfer...). */
export interface BookingLink {
  id: string;
  booking_id: string;
  url: string;
  label: string | null;
  added_by: string;
  created_at: string;
}

export interface BookingFile {
  id: string;
  booking_id: string;
  kind: FileKind;
  r2_key: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  upload_id: string | null;
  status: "uploading" | "ready" | "removed";
  uploaded_by: string;
  created_at: string;
  completed_at: string | null;
  downloaded_at: string | null;
  removed_at: string | null;
}
