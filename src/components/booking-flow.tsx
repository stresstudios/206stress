"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { formatMoney, formatRange } from "@/lib/time";
import type { PaymentOption, Service } from "@/lib/types";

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

interface Slot {
  start: string;
  end: string;
}
interface Hold {
  id: string;
  startsAt: string;
  endsAt: string;
  totalCents: number;
  amountDueCents: number;
  currency: string;
}
interface Props {
  services: Service[];
  signedIn: boolean;
  timeZone: string;
  minDate: string;
  maxDate: string;
  square: { applicationId: string; locationId: string; environment: "sandbox" | "production" };
}

let squareScript: Promise<void> | null = null;
function loadSquare(environment: Props["square"]["environment"]): Promise<void> {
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

const depositOf = (s: Service) => Math.ceil((s.price_cents * s.deposit_percent) / 100);

const button =
  "cursor-pointer rounded-md bg-white px-5 py-2.5 text-sm font-medium text-black hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-50";

export function BookingFlow({ services, signedIn, timeZone, minDate, maxDate, square }: Props) {
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [date, setDate] = useState(minDate);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [option, setOption] = useState<PaymentOption>("deposit");
  const [notes, setNotes] = useState("");
  const [hold, setHold] = useState<Hold | null>(null);
  const [phase, setPhase] = useState<"choose" | "pay" | "confirming" | "confirmed" | "delayed">("choose");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const service = services.find((s) => s.id === serviceId);
  const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" });

  // Load consolidated availability whenever the service or day changes.
  useEffect(() => {
    if (!serviceId || !date) return;
    const ctrl = new AbortController();
    fetch(`/api/availability?serviceId=${serviceId}&date=${date}`, { signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as { slots: Slot[] };
        setSlots(json.slots);
        setSlotsError(null);
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setSlots([]);
        setSlotsError(
          err.message === "503"
            ? "We can't check the team's calendars right now. Please try again in a few minutes."
            : "Could not load times. Please try again.",
        );
      });
    return () => ctrl.abort();
  }, [serviceId, date, reloadKey]);

  function pick(change: () => void) {
    change();
    setSlots(null);
    setSlot(null);
    setError(null);
  }

  async function reserve() {
    if (!slot || !service) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ serviceId, startsAt: slot.start, paymentOption: option, notes }),
      });
      if (res.status === 409) {
        setError("That time was just taken. Please pick another.");
        pick(() => setReloadKey((k) => k + 1));
        return;
      }
      if (!res.ok) throw new Error();
      setHold((await res.json()) as Hold);
      setPhase("pay");
    } catch {
      setError("Could not reserve that time. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  // Mount Square's hosted card fields once a hold exists. Card details go
  // from the iframe straight to Square; this page only ever sees a token.
  const cardRef = useRef<SquareCard | null>(null);
  const cardEl = useRef<HTMLDivElement>(null);
  const [cardReady, setCardReady] = useState(false);
  useEffect(() => {
    if (phase !== "pay") return;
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
        if (!cancelled) setError("Could not load the payment form. Refresh and try again.");
      }
    })();
    return () => {
      cancelled = true;
      cardRef.current?.destroy().catch(() => undefined);
      cardRef.current = null;
      setCardReady(false);
    };
  }, [phase, square.applicationId, square.locationId, square.environment]);

  async function pay() {
    if (!hold || !cardRef.current) return;
    setBusy(true);
    setError(null);
    try {
      const token = await cardRef.current.tokenize();
      if (token.status !== "OK" || !token.token) {
        setError(token.errors?.[0]?.message ?? "Check your card details and try again.");
        return;
      }
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bookingId: hold.id, sourceId: token.token }),
      });
      if (res.status === 402) {
        setError("Your card was declined. Try a different card.");
        return;
      }
      if (res.status === 409) {
        setError("Your hold on this time ran out. Please start again.");
        return;
      }
      if (!res.ok) {
        setError("Payment could not be processed. You have not been charged; please try again.");
        return;
      }
      setPhase("confirming");
    } catch {
      setError("Something went wrong. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // The booking is confirmed by Square's webhook, not by this page, so wait
  // for the server to say so.
  useEffect(() => {
    if (phase !== "confirming" || !hold) return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      const res = await fetch(`/api/bookings/${hold.id}`).catch(() => null);
      const json = res?.ok ? ((await res.json()) as { status: string }) : null;
      if (json?.status === "confirmed") {
        setPhase("confirmed");
      } else if (tries >= 30) {
        setPhase("delayed");
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [phase, hold]);

  if (!services.length) {
    return <p className="text-neutral-400">Online booking is not open yet. Please check back soon.</p>;
  }

  if (hold && (phase === "confirmed" || phase === "delayed" || phase === "confirming")) {
    return (
      <div className="space-y-4 rounded-lg border border-neutral-800 p-6" aria-live="polite">
        <h2 className="text-xl font-medium text-white">
          {phase === "confirmed"
            ? "You're booked"
            : phase === "confirming"
              ? "Confirming your payment…"
              : "Payment received, confirmation pending"}
        </h2>
        <p className="text-neutral-300">
          {service?.name} · {formatRange(hold.startsAt, hold.endsAt, timeZone)}
        </p>
        {phase === "confirmed" && (
          <p className="text-sm text-neutral-400">
            Paid {formatMoney(hold.amountDueCents, hold.currency)}
            {hold.amountDueCents < hold.totalCents &&
              `. The remaining ${formatMoney(hold.totalCents - hold.amountDueCents, hold.currency)} is due at your session`}
            .
          </p>
        )}
        {phase === "delayed" && (
          <p className="text-sm text-neutral-400">
            Your payment went through but confirmation is taking longer than usual. You do not
            need to pay again. Check My bookings in a few minutes.
          </p>
        )}
        {phase !== "confirming" && (
          <Link href="/dashboard" className="inline-block text-sm text-white underline">
            View my bookings
          </Link>
        )}
      </div>
    );
  }

  if (hold && phase === "pay") {
    return (
      <div className="max-w-md space-y-5">
        <div className="rounded-lg border border-neutral-800 p-5 text-sm">
          <p className="font-medium text-white">{service?.name}</p>
          <p className="mt-1 text-neutral-300">{formatRange(hold.startsAt, hold.endsAt, timeZone)}</p>
          <p className="mt-3 text-neutral-400">
            Due now:{" "}
            <span className="text-white">{formatMoney(hold.amountDueCents, hold.currency)}</span>
            {hold.amountDueCents < hold.totalCents &&
              ` (deposit on ${formatMoney(hold.totalCents, hold.currency)})`}
          </p>
          <p className="mt-1 text-xs text-neutral-500">This time is held for you for 15 minutes.</p>
        </div>
        <div ref={cardEl} className="min-h-[90px]" />
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button type="button" onClick={pay} disabled={busy || !cardReady} className={button}>
          {busy ? "Processing…" : `Pay ${formatMoney(hold.amountDueCents, hold.currency)}`}
        </button>
      </div>
    );
  }

  const field =
    "rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-white outline-none focus:border-neutral-400";
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap gap-4">
        <label className="space-y-1 text-sm text-neutral-300">
          <span className="block">Session</span>
          <select
            value={serviceId}
            onChange={(e) => pick(() => setServiceId(e.target.value))}
            className={field}
          >
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({formatMoney(s.price_cents)})
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm text-neutral-300">
          <span className="block">Date</span>
          <input
            type="date"
            value={date}
            min={minDate}
            max={maxDate}
            onChange={(e) => e.target.value && pick(() => setDate(e.target.value))}
            className={`${field} [color-scheme:dark]`}
          />
        </label>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm text-neutral-300">
          Open times <span className="text-neutral-500">({timeZone.replace(/_/g, " ")})</span>
        </h2>
        {slots === null ? (
          <p className="text-sm text-neutral-500">Checking calendars…</p>
        ) : slotsError ? (
          <p className="text-sm text-red-400">{slotsError}</p>
        ) : slots.length === 0 ? (
          <p className="text-sm text-neutral-500">Nothing open on this day. Try another date.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {slots.map((s) => (
              <button
                key={s.start}
                type="button"
                aria-pressed={slot?.start === s.start}
                onClick={() => setSlot(s)}
                className={`cursor-pointer rounded-md border px-3 py-2 text-sm ${
                  slot?.start === s.start
                    ? "border-white bg-white text-black"
                    : "border-neutral-700 text-neutral-200 hover:border-neutral-400"
                }`}
              >
                {timeFmt.format(new Date(s.start))}
              </button>
            ))}
          </div>
        )}
      </section>

      {slot && service && (
        <section className="max-w-md space-y-4 rounded-lg border border-neutral-800 p-5">
          <p className="text-sm text-white">{formatRange(slot.start, slot.end, timeZone)}</p>
          <fieldset className="space-y-2 text-sm text-neutral-300">
            <legend className="mb-1 text-neutral-400">Payment</legend>
            {service.deposit_percent < 100 && (
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="option"
                  checked={option === "deposit"}
                  onChange={() => setOption("deposit")}
                />
                Pay {service.deposit_percent}% deposit now ({formatMoney(depositOf(service))})
              </label>
            )}
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="option"
                checked={option === "full" || service.deposit_percent >= 100}
                onChange={() => setOption("full")}
              />
              Pay in full now ({formatMoney(service.price_cents)})
            </label>
          </fieldset>
          <label className="block space-y-1 text-sm text-neutral-300">
            <span>
              Notes for the engineer <span className="text-neutral-500">(optional)</span>
            </span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={1000}
              rows={3}
              className={`${field} w-full`}
            />
          </label>
          {error && <p className="text-sm text-red-400">{error}</p>}
          {signedIn ? (
            <button type="button" onClick={reserve} disabled={busy} className={button}>
              {busy ? "Reserving…" : "Continue to payment"}
            </button>
          ) : (
            <Link href="/login?next=/book" className={`${button} inline-block`}>
              Sign in to book
            </Link>
          )}
        </section>
      )}
      {!slot && error && <p className="text-sm text-red-400">{error}</p>}
    </div>
  );
}
