import { describe, expect, it } from "vitest";
import { consolidateBusy, generateSlots, mergeIntervals } from "@/lib/availability/intervals";
import { addDays, dateInTz, weekdayOf, zonedTimeToUtc } from "@/lib/time";

const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (iso: string) => Date.parse(iso);
const starts = (slots: { start: number }[]) =>
  slots.map((s) => new Date(s.start).toISOString().slice(11, 16));

describe("mergeIntervals", () => {
  it("coalesces overlapping and touching blocks and drops empty ones", () => {
    expect(
      mergeIntervals([
        { start: 50, end: 60 },
        { start: 0, end: 10 },
        { start: 10, end: 20 },
        { start: 15, end: 30 },
        { start: 40, end: 40 },
      ]),
    ).toEqual([
      { start: 0, end: 30 },
      { start: 50, end: 60 },
    ]);
  });
});

describe("consolidated availability", () => {
  const day = { start: at("2030-01-07T10:00:00Z"), end: at("2030-01-07T16:00:00Z") };
  const engineer = [{ start: at("2030-01-07T10:00:00Z"), end: at("2030-01-07T11:00:00Z") }];
  const producer = [{ start: at("2030-01-07T13:30:00Z"), end: at("2030-01-07T14:00:00Z") }];

  it("offers a slot only when every required person is free", () => {
    const slots = generateSlots({
      windows: [day],
      busy: consolidateBusy([engineer, producer]),
      durationMs: 2 * HOUR,
      stepMs: 30 * MIN,
    });
    // 11:00 and 11:30 fit between the two people's commitments; 14:00 is
    // the last start that still ends by closing.
    expect(starts(slots)).toEqual(["11:00", "11:30", "14:00"]);
  });

  it("with one person, their colleague's events do not block", () => {
    const slots = generateSlots({
      windows: [day],
      busy: consolidateBusy([engineer]),
      durationMs: 2 * HOUR,
      stepMs: 60 * MIN,
    });
    expect(starts(slots)).toEqual(["11:00", "12:00", "13:00", "14:00"]);
  });

  it("keeps the buffer clear on both sides of busy time", () => {
    const slots = generateSlots({
      windows: [day],
      busy: consolidateBusy([engineer, producer], 30 * MIN),
      durationMs: 60 * MIN,
      stepMs: 30 * MIN,
    });
    expect(starts(slots)).toEqual(["11:30", "12:00", "14:30", "15:00"]);
  });

  it("respects minimum notice and never runs past closing", () => {
    const slots = generateSlots({
      windows: [day],
      busy: [],
      durationMs: 2 * HOUR,
      stepMs: 60 * MIN,
      notBefore: at("2030-01-07T12:30:00Z"),
    });
    expect(starts(slots)).toEqual(["13:00", "14:00"]);
  });

  it("returns nothing when the day is fully blocked", () => {
    expect(
      generateSlots({ windows: [day], busy: [day], durationMs: HOUR, stepMs: 30 * MIN }),
    ).toEqual([]);
  });
});

describe("time zones", () => {
  const LA = "America/Los_Angeles";

  it("converts studio wall time to UTC in winter and summer", () => {
    expect(zonedTimeToUtc("2030-01-15", 10 * 60, LA).toISOString()).toBe("2030-01-15T18:00:00.000Z");
    expect(zonedTimeToUtc("2030-07-15", 10 * 60, LA).toISOString()).toBe("2030-07-15T17:00:00.000Z");
  });

  it("is correct on both DST changeover days", () => {
    // 2030-03-10: clocks jump 02:00 -> 03:00. 2030-11-03: 02:00 -> 01:00.
    expect(zonedTimeToUtc("2030-03-10", 10 * 60, LA).toISOString()).toBe("2030-03-10T17:00:00.000Z");
    expect(zonedTimeToUtc("2030-03-10", 0, LA).toISOString()).toBe("2030-03-10T08:00:00.000Z");
    expect(zonedTimeToUtc("2030-11-03", 10 * 60, LA).toISOString()).toBe("2030-11-03T18:00:00.000Z");
  });

  it("derives the studio-local date and weekday", () => {
    // 06:30 UTC is still the previous evening in Los Angeles.
    expect(dateInTz(new Date("2030-01-16T06:30:00Z"), LA)).toBe("2030-01-15");
    expect(weekdayOf("2030-01-15")).toBe(2); // Tuesday
    expect(addDays("2030-12-31", 1)).toBe("2031-01-01");
  });
});
