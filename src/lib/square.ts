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
}

export async function createPayment(input: CreatePaymentInput): Promise<SquarePayment> {
  // Tokens are single-use, so booking + token identifies one attempt: a
  // network retry is deduplicated, while a new card gets a fresh key.
  const idempotencyKey = createHash("sha256")
    .update(`${input.bookingId}:${input.sourceId}`)
    .digest("hex")
    .slice(0, 45);

  const res = await fetch(`${baseUrl()}/v2/payments`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${serverEnv.squareAccessToken}`,
      "content-type": "application/json",
      "square-version": serverEnv.squareApiVersion,
    },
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
      autocomplete: true,
    }),
    cache: "no-store",
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.payment) {
    const e = json.errors?.[0];
    throw new SquareError(res.status, e?.code ?? "UNKNOWN", e?.detail ?? "Square payment failed");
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

export function mapSquareStatus(status: SquarePayment["status"]): PaymentStatus {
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
