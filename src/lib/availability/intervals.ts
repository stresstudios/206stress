/**
 * Pure interval maths behind the consolidated calendar. Everything is in
 * epoch milliseconds and half-open: [start, end).
 */
export interface Interval {
  start: number;
  end: number;
}

/** Sorts and coalesces overlapping or touching intervals. */
export function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = intervals
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start);
  const merged: Interval[] = [];
  for (const cur of sorted) {
    const last = merged[merged.length - 1];
    if (last && cur.start <= last.end) {
      last.end = Math.max(last.end, cur.end);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

/**
 * Collapses busy blocks into one merged list. Given several people, a slot
 * that avoids the result is one where they are ALL free. `padMs` widens each
 * block on both sides to leave changeover time.
 */
export function consolidateBusy(
  perPerson: Interval[][],
  padMs = 0,
): Interval[] {
  return mergeIntervals(
    perPerson
      .flat()
      .map((i) => ({ start: i.start - padMs, end: i.end + padMs })),
  );
}

export interface SlotOptions {
  /** Opening windows to place slots in (for example, one day's hours). */
  windows: Interval[];
  /** Merged, sorted busy list from `consolidateBusy`. */
  busy: Interval[];
  durationMs: number;
  /** Gap between candidate start times. */
  stepMs: number;
  /** Earliest allowed start (now plus minimum notice). */
  notBefore?: number;
}

/** Candidate slots inside the windows that do not touch any busy block. */
export function generateSlots(opts: SlotOptions): Interval[] {
  const { windows, busy, durationMs, stepMs, notBefore = -Infinity } = opts;
  if (durationMs <= 0 || stepMs <= 0) return [];

  const slots: Interval[] = [];
  for (const w of mergeIntervals(windows)) {
    let b = 0; // index of the first busy block that could still matter
    for (let start = w.start; start + durationMs <= w.end; start += stepMs) {
      if (start < notBefore) continue;
      const end = start + durationMs;
      while (b < busy.length && busy[b].end <= start) b++;
      if (b < busy.length && busy[b].start < end) continue;
      slots.push({ start, end });
    }
  }
  return slots;
}

/** A candidate slot and the people who are free for all of it. */
export interface StaffedSlot extends Interval {
  staffIds: string[];
}

/**
 * Slots where at least one person is free, each listing everyone who is.
 * Each person's busy list is padded separately, so changeover time applies
 * to their own sessions only.
 */
export function slotsWithAnyoneFree(
  people: { id: string; busy: Interval[] }[],
  opts: Omit<SlotOptions, "busy">,
  padMs = 0,
): StaffedSlot[] {
  const byStart = new Map<number, StaffedSlot>();
  for (const person of people) {
    for (const s of generateSlots({
      ...opts,
      busy: consolidateBusy([person.busy], padMs),
    })) {
      const slot = byStart.get(s.start) ?? { ...s, staffIds: [] };
      slot.staffIds.push(person.id);
      byStart.set(s.start, slot);
    }
  }
  return [...byStart.values()].sort((a, b) => a.start - b.start);
}
