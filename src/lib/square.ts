import "server-only";
import { createHash, createHmac } from "node:crypto";
import { safeEqual } from "./crypto";
import { publicEnv, serverEnv } from "./env";
import type { PaymentStatus } from "./types";

const baseUrl = () =>
  publicEnv.squareEnvironment === "production"
    ? "https://connect.squareup.com"
    : "https://connect.squareupsandbox.com";

export interface SquarePayment {
  id: string;
  status: "APPROVED" | "PENDING" | "COMPLETED" | "CANCELED" | "FAILED";
  amount_money: { amount: number; currency: string };
  reference_id?: string;
  order_id?: string;
  receipt_url?: string;
}

export class SquareError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface CreatePaymentInput {
  /** Single-use token from the Web Payments SDK. Card data never reaches us. */
  sourceId: string;
  /** Buyer verification (3-D Secure) token, when the SDK produced one. */
  verificationToken?: string;
  amountCents: number;
  currency: string;
  bookingId: string;
  buyerEmail?: string | null;
  note: string;
  /** Order to attach, so receipts show what was bought instead of "Custom Amount". */
  orderId?: string;
}

const headers = () => ({
  authorization: `Bearer ${serverEnv.squareAccessToken}`,
  "content-type": "application/json",
  "square-version": serverEnv.squareApiVersion,
});

export interface OrderLine {
  /** "Tracking Session (2 hr) + Rush mix and master" */
  name: string;
  /** "Deposit", "Balance", "Paid in full" */
  variation: string;
  /** Shown under the item, e.g. the session time. */
  note?: string;
}

/**
 * Creates a one-line order for exactly `amountCents`, so the payment made
 * against it shows the service on Square receipts and in the dashboard.
 * The order total must match the payment amount, so there is no tax line.
 */
export async function createOrder(input: {
  bookingId: string;
  sourceId: string;
  amountCents: number;
  currency: string;
  line: OrderLine;
}): Promise<string> {
  const idempotencyKey = createHash("sha256")
    .update(`order:${input.bookingId}:${input.sourceId}`)
    .digest("hex")
    .slice(0, 45);
  const res = await fetch(`${baseUrl()}/v2/orders`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      idempotency_key: idempotencyKey,
      order: {
        location_id: publicEnv.squareLocationId,
        reference_id: input.bookingId,
        line_items: [
          {
            name: input.line.name.slice(0, 512),
            variation_name: input.line.variation.slice(0, 400),
            ...(input.line.note
              ? { note: input.line.note.slice(0, 2000) }
              : {}),
            quantity: "1",
            base_price_money: {
              amount: input.amountCents,
              currency: input.currency,
            },
          },
        ],
      },
    }),
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.order?.id) {
    const e = json.errors?.[0];
    throw new SquareError(
      res.status,
      e?.code ?? "UNKNOWN",
      e?.detail ?? "Square order failed",
    );
  }
  return json.order.id as string;
}

export async function createPayment(
  input: CreatePaymentInput,
): Promise<SquarePayment> {
  // Tokens are single-use, so booking + token identifies one attempt: a
  // network retry is deduplicated, while a new card gets a fresh key.
  const idempotencyKey = createHash("sha256")
    .update(`${input.bookingId}:${input.sourceId}`)
    .digest("hex")
    .slice(0, 45);

  const res = await fetch(`${baseUrl()}/v2/payments`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      source_id: input.sourceId,
      verification_token: input.verificationToken,
      idempotency_key: idempotencyKey,
      amount_money: { amount: input.amountCents, currency: input.currency },
      location_id: publicEnv.squareLocationId,
      // Carried back on every webhook; this is how payments find bookings.
      reference_id: input.bookingId,
      buyer_email_address: input.buyerEmail ?? undefined,
      note: input.note.slice(0, 500),
      ...(input.orderId ? { order_id: input.orderId } : {}),
      autocomplete: true,
    }),
    cache: "no-store",
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.payment) {
    const e = json.errors?.[0];
    throw new SquareError(
      res.status,
      e?.code ?? "UNKNOWN",
      e?.detail ?? "Square payment failed",
    );
  }
  return json.payment as SquarePayment;
}

/**
 * Square signs each webhook with HMAC-SHA256 over the exact notification URL
 * followed by the raw request body, base64 encoded.
 */
export function verifySquareSignature(
  rawBody: string,
  signature: string | null,
  signatureKey: string,
  notificationUrl: string,
): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", signatureKey)
    .update(notificationUrl + rawBody)
    .digest("base64");
  return safeEqual(signature, expected);
}

export function mapSquareStatus(
  status: SquarePayment["status"],
): PaymentStatus {
  switch (status) {
    case "COMPLETED":
      return "completed";
    case "FAILED":
      return "failed";
    case "CANCELED":
      return "cancelled";
    default:
      return "pending";
  }
}
