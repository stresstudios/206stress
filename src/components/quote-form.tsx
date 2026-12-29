"use client";

import { useState } from "react";
import { formatMoney } from "@/lib/time";

interface Props {
  bookingId: string;
  customerName: string;
  depositCents: number;
  currency: string;
  action: (formData: FormData) => Promise<void>;
  inputClass: string;
  buttonClass: string;
}

/**
 * Final price for quote-priced work. Shows, as staff type, what the client
 * will still owe once their deposit is taken off, which is the amount the
 * quote email asks them to pay.
 */
export function QuoteForm({
  bookingId,
  customerName,
  depositCents,
  currency,
  action,
  inputClass,
  buttonClass,
}: Props) {
  const [price, setPrice] = useState("");
  const cents = /^\d{1,6}(\.\d{1,2})?$/.test(price.trim())
    ? Math.round(Number(price) * 100)
    : null;
  const tooLow = cents !== null && cents < depositCents;

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="bookingId" value={bookingId} />
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-bark">
          <span>Final price $</span>
          <input
            name="price"
            inputMode="decimal"
            required
            pattern="\d+(\.\d{1,2})?"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            aria-label={`Final price for ${customerName}`}
            aria-describedby={`quote-${bookingId}`}
            className={`${inputClass} w-28`}
          />
        </label>
        <button
          type="submit"
          disabled={tooLow}
          className={`${buttonClass} disabled:opacity-40`}
        >
          Set price and email quote
        </button>
      </div>
      <p id={`quote-${bookingId}`} className="text-bark" aria-live="polite">
        {cents === null
          ? `The ${formatMoney(depositCents, currency)} deposit they paid comes off the final price.`
          : tooLow
            ? `The price can't be less than the ${formatMoney(depositCents, currency)} deposit already paid.`
            : `${formatMoney(cents, currency)} quote − ${formatMoney(depositCents, currency)} deposit = ` +
              `${formatMoney(cents - depositCents, currency)} left for ${customerName} to pay.`}
      </p>
    </form>
  );
}
