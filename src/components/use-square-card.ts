"use client";

import { useEffect, useRef, useState } from "react";

type TokenResult = {
  status: string;
  token?: string;
  errors?: { message: string }[];
};

interface SquareCard {
  attach(target: HTMLElement): Promise<void>;
  tokenize(): Promise<TokenResult>;
  destroy(): Promise<void>;
}
interface SquareWallet {
  attach?(target: HTMLElement, options?: object): Promise<void>;
  tokenize(): Promise<TokenResult>;
  destroy?(): Promise<void>;
}
interface SquarePayments {
  card(): Promise<SquareCard>;
  paymentRequest(req: object): unknown;
  applePay(req: unknown): Promise<SquareWallet>;
  googlePay(req: unknown): Promise<SquareWallet>;
}
declare global {
  interface Window {
    Square?: { payments(appId: string, locationId: string): SquarePayments };
  }
}

export interface SquareConfig {
  applicationId: string;
  locationId: string;
  environment: "sandbox" | "production";
}

export type PayMethod = "card" | "applePay" | "googlePay";

let squareScript: Promise<void> | null = null;
function loadSquare(environment: SquareConfig["environment"]): Promise<void> {
  squareScript ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src =
      environment === "production"
        ? "https://web.squarecdn.com/v1/square.js"
        : "https://sandbox.web.squarecdn.com/v1/square.js";
    s.onload = () => resolve();
    s.onerror = () => {
      squareScript = null;
      reject(new Error("Could not load the payment form"));
    };
    document.head.appendChild(s);
  });
  return squareScript;
}

/** Square wants the amount as a decimal string, e.g. "60.00". */
const toAmount = (cents: number) => (cents / 100).toFixed(2);

/**
 * Mounts Square's payment options while `active` is true: the hosted card
 * fields in `cardEl`, the Google Pay button in `googlePayEl`, and Apple Pay
 * (Safari on Apple devices, once the domain is registered with Square).
 * Wallets that aren't available on the device are simply not offered.
 * Card and wallet details go straight to Square; the page only ever sees
 * the single-use token returned by `tokenize`.
 */
export function useSquareCard(
  active: boolean,
  square: SquareConfig,
  amountCents: number,
  currency: string,
) {
  const cardRef = useRef<SquareCard | null>(null);
  const walletsRef = useRef<{
    applePay?: SquareWallet;
    googlePay?: SquareWallet;
  }>({});
  const cardEl = useRef<HTMLDivElement>(null);
  const googlePayEl = useRef<HTMLDivElement>(null);
  const [cardReady, setCardReady] = useState(false);
  const [wallets, setWallets] = useState({ applePay: false, googlePay: false });
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    (async () => {
      try {
        await loadSquare(square.environment);
        const payments = window.Square!.payments(
          square.applicationId,
          square.locationId,
        );
        const card = await payments.card();
        if (cancelled || !cardEl.current) return void card.destroy();
        await card.attach(cardEl.current);
        cardRef.current = card;
        setCardReady(true);

        const request = () =>
          payments.paymentRequest({
            countryCode: "US",
            currencyCode: currency.toUpperCase(),
            total: { amount: toAmount(amountCents), label: "Stress Studios" },
          });
        // Each wallet throws when the browser or device can't use it.
        const [apple, google] = await Promise.allSettled([
          payments.applePay(request()),
          payments.googlePay(request()),
        ]);
        if (cancelled) return;
        if (apple.status === "fulfilled") {
          walletsRef.current.applePay = apple.value;
          setWallets((w) => ({ ...w, applePay: true }));
        }
        if (google.status === "fulfilled" && googlePayEl.current) {
          await google.value.attach?.(googlePayEl.current, {
            buttonColor: "black",
            buttonSizeMode: "fill",
            buttonType: "pay",
          });
          if (cancelled) return;
          walletsRef.current.googlePay = google.value;
          setWallets((w) => ({ ...w, googlePay: true }));
        }
      } catch {
        if (!cancelled)
          setLoadError(
            "Could not load the payment form. Refresh and try again.",
          );
      }
    })();
    return () => {
      cancelled = true;
      cardRef.current?.destroy().catch(() => undefined);
      cardRef.current = null;
      walletsRef.current.googlePay?.destroy?.().catch(() => undefined);
      walletsRef.current = {};
      setCardReady(false);
      setWallets({ applePay: false, googlePay: false });
    };
  }, [
    active,
    square.applicationId,
    square.locationId,
    square.environment,
    amountCents,
    currency,
  ]);

  /**
   * Returns a payment token, or an error message for the customer. Call it
   * first thing in a click handler: Apple Pay only opens from a tap.
   */
  async function tokenize(
    method: PayMethod = "card",
  ): Promise<{ token: string } | { error: string }> {
    const source =
      method === "card" ? cardRef.current : walletsRef.current[method];
    if (!source) return { error: "The payment form is still loading." };
    let result: TokenResult;
    try {
      result = await source.tokenize();
    } catch {
      return { error: "Payment was cancelled. You have not been charged." };
    }
    if (result.status !== "OK" || !result.token) {
      if (method !== "card")
        return { error: "Payment was cancelled. You have not been charged." };
      return {
        error:
          result.errors?.[0]?.message ??
          "Check your card details and try again.",
      };
    }
    return { token: result.token };
  }

  return { cardEl, googlePayEl, cardReady, wallets, loadError, tokenize };
}
