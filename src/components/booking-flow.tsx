"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { maxHoursFor, priceFor, priceLabel } from "@/lib/pricing";
import { formatMoney, formatRange } from "@/lib/time";
import type { PaymentOption, Service, ServiceAddon } from "@/lib/types";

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
  startsAt: string | null;
  endsAt: string | null;
  totalCents: number;
  amountDueCents: number;
  quoteRequired: boolean;
  currency: string;
}
interface Props {
  services: Service[];
  addons: ServiceAddon[];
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

/** Request-type services need a brief; this matches the server's minimum. */
const MIN_BRIEF_LENGTH = 10;

const button =
  "cursor-pointer rounded-md bg-forest px-5 py-2.5 text-sm font-medium text-white hover:bg-forest-deep disabled:cursor-not-allowed disabled:opacity-50";
const field =
  "rounded-md border border-edge bg-field px-3 py-2 text-sm text-ink outline-none focus:border-leaf";
const panel = "rounded-lg border border-edge p-5";

export function BookingFlow({ services, addons, signedIn, timeZone, minDate, maxDate, square }: Props) {
  const requested = useSearchParams().get("service");
  const [serviceId, setServiceId] = useState(
    services.find((s) => s.id === requested)?.id ?? services[0]?.id ?? "",
  );
  const service = services.find((s) => s.id === serviceId);
  const [hours, setHours] = useState(service?.min_hours ?? 1);
  const [date, setDate] = useState(minDate);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [option, setOption] = useState<PaymentOption>("deposit");
  const [addonIds, setAddonIds] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [hold, setHold] = useState<Hold | null>(null);
  const [phase, setPhase] = useState<"choose" | "pay" | "confirming" | "confirmed" | "delayed">("choose");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const isSlot = service?.scheduling === "slot";
  const isHourly = service?.pricing === "hourly";
  const serviceAddons = addons.filter((a) => a.service_id === serviceId);
  const chosenAddons = serviceAddons.filter((a) => addonIds.includes(a.id));
  const price = service ? priceFor(service, hours, chosenAddons) : null;
  const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" });

  // Load consolidated availability whenever the service, length or day changes.
  useEffect(() => {
    if (!serviceId || !isSlot || !date) return;
    const ctrl = new AbortController();
    const query = new URLSearchParams({ serviceId, date });
    if (isHourly) query.set("hours", String(hours));
    fetch(`/api/availability?${query}`, { signal: ctrl.signal })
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
  }, [serviceId, isSlot, isHourly, hours, date, reloadKey]);

  /** Any change to what is being booked invalidates the loaded times. */
  function pick(change: () => void) {
    change();
    setSlots(null);
    setSlot(null);
    setError(null);
  }

  function chooseService(id: string) {
    const next = services.find((s) => s.id === id);
    pick(() => {
      setServiceId(id);
      setHours(next?.min_hours ?? 1);
      setOption("deposit");
      setAddonIds([]);
    });
  }

  async function reserve() {
    if (!service || !price) return;
    if (isSlot && !slot) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          serviceId,
          paymentOption: price.canChoose ? option : price.canPayDeposit ? "deposit" : "full",
          startsAt: isSlot ? slot?.start : undefined,
          hours: isHourly ? hours : undefined,
          addonIds: chosenAddons.map((a) => a.id),
          notes,
        }),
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
      setError("Could not start your booking. Please try again.");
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
        setError("Your hold ran out. Please start again.");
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
    return <p className="text-bark">Online booking is not open yet. Please check back soon.</p>;
  }

  const when = hold?.startsAt && hold.endsAt ? formatRange(hold.startsAt, hold.endsAt, timeZone) : null;

  if (hold && phase !== "choose" && phase !== "pay") {
    return (
      <div className={`${panel} space-y-4`} aria-live="polite">
        <h2 className="text-xl font-medium text-ink">
          {phase === "confirming"
            ? "Confirming your payment…"
            : phase === "delayed"
              ? "Payment received, confirmation pending"
              : when
                ? "You're booked"
                : "Request received"}
        </h2>
        <p className="text-ink/85">
          {service?.name}
          {when && ` · ${when}`}
        </p>
        {phase === "confirmed" && (
          <p className="text-sm text-bark">
            Paid {formatMoney(hold.amountDueCents, hold.currency)}.{" "}
            {hold.quoteRequired
              ? "That's your deposit. We'll be in touch with a quote for the final price before any work starts."
              : hold.amountDueCents < hold.totalCents
                ? `The remaining ${formatMoney(hold.totalCents - hold.amountDueCents, hold.currency)} is due ${when ? "at your session" : "once the work is delivered"}.`
                : !when && "We'll be in touch to arrange the details."}
          </p>
        )}
        {phase === "delayed" && (
          <p className="text-sm text-bark">
            Your payment went through but confirmation is taking longer than usual. You do not
            need to pay again. Check My bookings in a few minutes.
          </p>
        )}
        {phase !== "confirming" && (
          <Link href="/dashboard" className="inline-block text-sm text-leaf underline">
            View my bookings
          </Link>
        )}
      </div>
    );
  }

  if (hold && phase === "pay") {
    return (
      <div className="max-w-md space-y-5">
        <div className={`${panel} text-sm`}>
          <p className="font-semibold text-ink">{service?.name}</p>
          {when && <p className="mt-1 text-ink/85">{when}</p>}
          <p className="mt-3 text-bark">
            Due now:{" "}
            <span className="font-semibold text-ink">{formatMoney(hold.amountDueCents, hold.currency)}</span>
            {hold.quoteRequired
              ? " deposit (final price by quote)"
              : hold.amountDueCents < hold.totalCents &&
                ` (deposit on ${formatMoney(hold.totalCents, hold.currency)})`}
          </p>
          {when && <p className="mt-1 text-xs text-bark">This time is held for you for 15 minutes.</p>}
        </div>
        <div ref={cardEl} className="min-h-[90px]" />
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
        <button type="button" onClick={pay} disabled={busy || !cardReady} className={button}>
          {busy ? "Processing…" : `Pay ${formatMoney(hold.amountDueCents, hold.currency)}`}
        </button>
      </div>
    );
  }

  const briefTooShort = !isSlot && notes.trim().length < MIN_BRIEF_LENGTH;
  const ready = isSlot ? !!slot : true;

  return (
    <div className="space-y-8">
      <fieldset>
        <legend className="mb-3 text-sm text-ink/85">What are you booking?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {services.map((s) => {
            const label = priceLabel(s);
            const selected = s.id === serviceId;
            return (
              <label
                key={s.id}
                className={`flex cursor-pointer items-baseline justify-between gap-3 rounded-lg border px-4 py-3 text-sm has-focus-visible:outline-2 has-focus-visible:outline-leaf ${
                  selected ? "border-leaf bg-moss" : "border-edge hover:border-leaf"
                }`}
              >
                <span>
                  <input
                    type="radio"
                    name="service"
                    className="sr-only"
                    checked={selected}
                    onChange={() => chooseService(s.id)}
                  />
                  <span className="font-medium text-ink">{s.name}</span>
                </span>
                <span className="text-right text-leaf">
                  {label.price}
                  {label.note && <span className="block text-xs text-bark">{label.note}</span>}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {service && (service.description || service.details.length > 0) && (
        <section className="max-w-xl space-y-2 text-sm">
          {service.description && <p className="text-bark">{service.description}</p>}
          {service.details.length > 0 && (
            <ul className="list-disc space-y-1 pl-4 text-ink/80 marker:text-leaf">
              {service.details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {isSlot && (
        <>
          <div className="flex flex-wrap gap-4">
            {isHourly && service && (
              <label className="space-y-1 text-sm text-ink/85">
                <span className="block">Length</span>
                <span className={`${field} flex items-center gap-3 py-1`}>
                  <button
                    type="button"
                    aria-label="One hour less"
                    disabled={hours <= service.min_hours}
                    onClick={() => pick(() => setHours((h) => h - 1))}
                    className="cursor-pointer px-2 text-lg leading-none disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    −
                  </button>
                  <output aria-live="polite" className="min-w-28 text-center">
                    {hours} hours ({formatMoney(service.price_cents * hours)})
                  </output>
                  <button
                    type="button"
                    aria-label="One hour more"
                    disabled={hours >= maxHoursFor(service)}
                    onClick={() => pick(() => setHours((h) => h + 1))}
                    className="cursor-pointer px-2 text-lg leading-none disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    +
                  </button>
                </span>
              </label>
            )}
            <label className="space-y-1 text-sm text-ink/85">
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
            <h2 className="text-sm text-ink/85">
              Open start times <span className="text-bark">({timeZone.replace(/_/g, " ")})</span>
            </h2>
            <p className="text-xs text-bark">
              Open 24/7. Sessions can start any time at least 2 hours from now and may run past
              midnight.
            </p>
            {slots === null ? (
              <p className="text-sm text-bark">Checking the team&apos;s calendars…</p>
            ) : slotsError ? (
              <p role="alert" className="text-sm text-red-400">
                {slotsError}
              </p>
            ) : slots.length === 0 ? (
              <p className="text-sm text-bark">Nothing open on this day. Try another date or a shorter session.</p>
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
                        ? "border-leaf bg-forest text-white"
                        : "border-edge bg-field text-ink hover:border-leaf"
                    }`}
                  >
                    {timeFmt.format(new Date(s.start))}
                  </button>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {service && price && ready && (
        <section className={`${panel} max-w-md space-y-4`}>
          {slot ? (
            <p className="text-sm font-medium text-ink">{formatRange(slot.start, slot.end, timeZone)}</p>
          ) : (
            <p className="text-sm text-bark">
              No time to pick for this one. Tell us about the project
              {price.quoteRequired ? ", pay the deposit, and we'll send your quote." : " and we'll arrange the rest with you."}
            </p>
          )}

          {serviceAddons.length > 0 && (
            <fieldset className="space-y-2 text-sm text-ink/85">
              <legend className="mb-1 text-bark">Add-ons</legend>
              {serviceAddons.map((a) => (
                <label key={a.id} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1 accent-forest"
                    checked={addonIds.includes(a.id)}
                    onChange={(e) =>
                      setAddonIds((ids) =>
                        e.target.checked ? [...ids, a.id] : ids.filter((id) => id !== a.id),
                      )
                    }
                  />
                  <span>
                    {a.name} (+{formatMoney(a.price_cents)})
                    {a.description && <span className="block text-xs text-bark">{a.description}</span>}
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          <fieldset className="space-y-2 text-sm text-ink/85">
            <legend className="mb-1 text-bark">Payment</legend>
            {price.quoteRequired ? (
              <p>
                {formatMoney(price.depositCents)} deposit now. The final price depends on your
                project and is quoted before work starts.
              </p>
            ) : price.canPayDeposit && !price.canChoose ? (
              <p>
                {formatMoney(price.depositCents)} deposit now. The remaining{" "}
                {formatMoney(price.totalCents - price.depositCents)} is due once the work is delivered.
              </p>
            ) : price.canChoose ? (
              <>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="option"
                    className="accent-forest"
                    checked={option === "deposit"}
                    onChange={() => setOption("deposit")}
                  />
                  Pay {service.deposit_percent}% deposit now ({formatMoney(price.depositCents)})
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="option"
                    className="accent-forest"
                    checked={option === "full"}
                    onChange={() => setOption("full")}
                  />
                  Pay in full now ({formatMoney(price.totalCents)})
                </label>
              </>
            ) : (
              <p>{formatMoney(price.totalCents)}, paid in full now.</p>
            )}
          </fieldset>

          <label className="block space-y-1 text-sm text-ink/85">
            <span className="block">
              {isSlot ? "Notes for the team" : "About your project"}{" "}
              {isSlot && <span className="text-bark">(optional)</span>}
            </span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={2000}
              rows={isSlot ? 3 : 5}
              required={!isSlot}
              placeholder={
                isSlot ? undefined : "Number of songs or clips, lengths, deadlines, links to references…"
              }
              className={`${field} w-full`}
            />
          </label>

          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}
          {signedIn ? (
            <button type="button" onClick={reserve} disabled={busy || briefTooShort} className={button}>
              {busy ? "One moment…" : "Continue to payment"}
            </button>
          ) : (
            <Link href={`/login?next=${encodeURIComponent(`/book?service=${serviceId}`)}`} className={`${button} inline-block`}>
              Sign in to continue
            </Link>
          )}
        </section>
      )}
      {!ready && error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
