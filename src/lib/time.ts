/** Time-zone helpers built on Intl, so there is no date library to keep in sync. */

const formatters = new Map<string, Intl.DateTimeFormat>();

function partsIn(date: Date, timeZone: string): Record<string, number> {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, fmt);
  }
  const out: Record<string, number> = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return out;
}

/** Offset of `timeZone` from UTC at `date`, in milliseconds (local minus UTC). */
export function tzOffsetMs(date: Date, timeZone: string): number {
  const p = partsIn(date, timeZone);
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * The UTC instant at which wall clocks in `timeZone` read `minutes` past
 * midnight on `date` (YYYY-MM-DD). Correct across DST changes; a wall time
 * skipped by spring-forward resolves to the instant just after the gap.
 */
export function zonedTimeToUtc(
  date: string,
  minutes: number,
  timeZone: string,
): Date {
  const [y, m, d] = date.split("-").map(Number);
  const naive = Date.UTC(y, m - 1, d, 0, minutes);
  const first = naive - tzOffsetMs(new Date(naive), timeZone);
  const second = naive - tzOffsetMs(new Date(first), timeZone);
  return new Date(second);
}

/** Midnight-to-midnight bounds of a studio-local date, in epoch ms (23 or 25 hours on DST days). */
export function localDayBounds(
  date: string,
  timeZone: string,
): { start: number; end: number } {
  return {
    start: zonedTimeToUtc(date, 0, timeZone).getTime(),
    end: zonedTimeToUtc(addDays(date, 1), 0, timeZone).getTime(),
  };
}

/** Calendar date (YYYY-MM-DD) of an instant as seen in `timeZone`. */
export function dateInTz(date: Date, timeZone: string): string {
  const p = partsIn(date, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Day of week (0 = Sunday) of a YYYY-MM-DD calendar date. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** "14:30" or "14:30:00" to minutes past midnight. */
export function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function formatRange(
  start: string | Date,
  end: string | Date,
  timeZone: string,
): string {
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const short = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  });
  return `${day.format(new Date(start))}, ${short.format(new Date(start))} – ${time.format(new Date(end))}`;
}

/** A booking's time, or a placeholder for work that is arranged afterwards. */
export function formatWhen(
  b: { starts_at: string | null; ends_at: string | null },
  timeZone: string,
): string {
  return b.starts_at && b.ends_at
    ? formatRange(b.starts_at, b.ends_at, timeZone)
    : "To be arranged";
}

export function formatMoney(cents: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    // "$60", not "$60.00", when there are no cents to show.
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}
