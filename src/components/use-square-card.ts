"use client";

import { useEffect, useRef, useState } from "react";

interface SquareCard {
  attach(target: HTMLElement): Promise<void>;
  tokenize(): Promise<{ status: string; token?: string; errors?: { message: string }[] }>;
  destroy(): Promise<void>;
}
declare global {
  interface Window {
    Square?: { payments(appId: string, locationId: string): { card(): Promise<SquareCard> } };
  }
}

export interface SquareConfig {
  applicationId: string;
  locationId: string;
  environment: "sandbox" | "production";
}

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

/**
 * Mounts Square's hosted card fields into `cardEl` while `active` is true.
 * Card details go from Square's iframe straight to Square; the page only
 * ever sees the single-use token returned by `tokenize`.
 */
export function useSquareCard(active: boolean, square: SquareConfig) {
  const cardRef = useRef<SquareCard | null>(null);
  const cardEl = useRef<HTMLDivElement>(null);
  const [cardReady, setCardReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    (async () => {
      try {
        await loadSquare(square.environment);
        const card = await window.Square!.payments(square.applicationId, square.locationId).card();
        if (cancelled || !cardEl.current) return void card.destroy();
        await card.attach(cardEl.current);
        cardRef.current = card;
        setCardReady(true);
      } catch {
        if (!cancelled) setLoadError("Could not load the payment form. Refresh and try again.");
      }
    })();
    return () => {
      cancelled = true;
      cardRef.current?.destroy().catch(() => undefined);
      cardRef.current = null;
      setCardReady(false);
    };
  }, [active, square.applicationId, square.locationId, square.environment]);

  /** Returns a card token, or an error message for the customer. */
  async function tokenize(): Promise<{ token: string } | { error: string }> {
    if (!cardRef.current) return { error: "The payment form is still loading." };
    const result = await cardRef.current.tokenize();
    if (result.status !== "OK" || !result.token) {
      return { error: result.errors?.[0]?.message ?? "Check your card details and try again." };
    }
    return { token: result.token };
  }

  return { cardEl, cardReady, loadError, tokenize };
}
