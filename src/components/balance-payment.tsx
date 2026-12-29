"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PaymentOptions } from "./payment-options";
import {
  useSquareCard,
  type PayMethod,
  type SquareConfig,
} from "./use-square-card";

interface Props {
  bookingId: string;
  amountCents: number;
  /** Paid so far; the webhook raises it by amountCents when the charge lands. */
  paidCents: number;
  currency: string;
  square: SquareConfig;
}

const ERRORS: Record<string, string> = {
  amount_changed:
    "Your balance has changed since this page loaded. Refresh to see the new amount.",
  nothing_due: "There's nothing left to pay on this booking.",
  payment_in_progress:
    "A payment for this booking is already going through. Check My bookings in a few minutes before trying again.",
};

export function BalancePayment({
  bookingId,
  amountCents,
  paidCents,
  currency,
  square,
}: Props) {
  const [phase, setPhase] = useState<"pay" | "confirming" | "paid" | "delayed">(
    "pay",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { cardEl, googlePayEl, cardReady, wallets, loadError, tokenize } =
    useSquareCard(phase === "pay", square, amountCents, currency);

  async function pay(method: PayMethod) {
    // Start tokenizing first: Apple Pay only opens straight from the tap.
    const pending = tokenize(method);
    setBusy(true);
    setError(null);
    try {
      const token = await pending;
      if ("error" in token) {
        setError(token.error);
        return;
      }
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          bookingId,
          sourceId: token.token,
          expectedAmountCents: amountCents,
        }),
      });
      if (res.ok) {
        setPhase("confirming");
        return;
      }
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      setError(
        res.status === 402
          ? "Your card was declined. Try a different card."
          : (ERRORS[json.error ?? ""] ??
              "Payment could not be processed. You have not been charged; please try again."),
      );
    } catch {
      setError("Something went wrong. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // The amount paid only moves when Square's webhook is recorded.
  useEffect(() => {
    if (phase !== "confirming") return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      const res = await fetch(`/api/bookings/${bookingId}`).catch(() => null);
      const json = res?.ok
        ? ((await res.json()) as { amountPaidCents: number })
        : null;
      if (json && json.amountPaidCents >= paidCents + amountCents) {
        setPhase("paid");
      } else if (tries >= 30) {
        setPhase("delayed");
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [phase, bookingId, paidCents, amountCents]);

  if (phase !== "pay") {
    return (
      <div
        className="space-y-3 rounded-lg border border-edge p-5"
        aria-live="polite"
      >
        <h2 className="text-xl font-medium text-ink">
          {phase === "confirming"
            ? "Confirming your payment…"
            : phase === "paid"
              ? "Paid in full. Thank you!"
              : "Payment received, confirmation pending"}
        </h2>
        {phase === "delayed" && (
          <p className="text-sm text-bark">
            Your payment went through but is taking longer than usual to show
            up. You do not need to pay again.
          </p>
        )}
        {phase !== "confirming" && (
          <Link
            href="/dashboard"
            className="inline-block text-sm text-leaf underline"
          >
            View my bookings
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-md">
      <PaymentOptions
        cardEl={cardEl}
        googlePayEl={googlePayEl}
        cardReady={cardReady}
        wallets={wallets}
        busy={busy}
        error={error || loadError}
        amountCents={amountCents}
        currency={currency}
        onPay={pay}
      />
    </div>
  );
}
