"use client";

import type { RefObject } from "react";
import { formatMoney } from "@/lib/time";
import type { PayMethod } from "./use-square-card";

const button =
  "w-full cursor-pointer rounded-md bg-forest px-5 py-2.5 text-sm font-medium text-white hover:bg-forest-deep disabled:cursor-not-allowed disabled:opacity-50";

interface Props {
  cardEl: RefObject<HTMLDivElement | null>;
  googlePayEl: RefObject<HTMLDivElement | null>;
  cardReady: boolean;
  wallets: { applePay: boolean; googlePay: boolean };
  busy: boolean;
  error: string | null;
  amountCents: number;
  currency: string;
  onPay(method: PayMethod): void;
}

/** Apple Pay and Google Pay (when the device supports them), then the card form. */
export function PaymentOptions({ cardEl, googlePayEl, ...p }: Props) {
  const anyWallet = p.wallets.applePay || p.wallets.googlePay;
  return (
    <div className="space-y-4">
      {p.wallets.applePay && (
        <button
          type="button"
          aria-label="Pay with Apple Pay"
          onClick={() => p.onPay("applePay")}
          disabled={p.busy}
          className="apple-pay-button h-11 w-full cursor-pointer rounded-md disabled:opacity-50"
        />
      )}
      {/* Square draws the Google Pay button here; kept mounted so it can attach. */}
      <div
        ref={googlePayEl}
        role={p.wallets.googlePay ? "button" : undefined}
        aria-label={p.wallets.googlePay ? "Pay with Google Pay" : undefined}
        aria-hidden={!p.wallets.googlePay}
        onClick={() => p.wallets.googlePay && !p.busy && p.onPay("googlePay")}
        className={
          p.wallets.googlePay
            ? "h-11 w-full cursor-pointer"
            : "h-0 overflow-hidden"
        }
      />
      {anyWallet && (
        <div className="flex items-center gap-3 text-xs text-bark">
          <span className="h-px flex-1 bg-edge" />
          or pay with card
          <span className="h-px flex-1 bg-edge" />
        </div>
      )}
      <div ref={cardEl} className="min-h-[90px]" />
      {p.error && (
        <p role="alert" className="text-sm text-red-700">
          {p.error}
        </p>
      )}
      <button
        type="button"
        onClick={() => p.onPay("card")}
        disabled={p.busy || !p.cardReady}
        className={button}
      >
        {p.busy
          ? "Processing…"
          : `Pay ${formatMoney(p.amountCents, p.currency)} by card`}
      </button>
    </div>
  );
}
