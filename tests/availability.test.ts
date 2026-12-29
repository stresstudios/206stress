import { describe, expect, it } from "vitest";
import {
  consolidateBusy,
  generateSlots,
  mergeIntervals,
  slotsWithAnyoneFree,
} from "@/lib/availability/intervals";
import {
  addDays,
  dateInTz,
  localDayBounds,
  weekdayOf,
  zonedTimeToUtc,
} from "@/lib/time";
import { MIN_NOTICE_MINUTES, SLOT_STEP_MINUTES } from "@/lib/availability";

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
  const day = {
    start: at("2030-01-07T10:00:00Z"),
    end: at("2030-01-07T16:00:00Z"),
  };
  const engineer = [
    { start: at("2030-01-07T10:00:00Z"), end: at("2030-01-07T11:00:00Z") },
  ];
  const producer = [
    { start: at("2030-01-07T13:30:00Z"), end: at("2030-01-07T14:00:00Z") },
  ];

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

  it("24/7: offers starts all day, including sessions that run past midnight", () => {
    const day = localDayBounds("2030-01-07", "UTC");
    const durationMs = 3 * HOUR;
    const slots = generateSlots({
      windows: [{ start: day.start, end: day.end - 1 + durationMs }],
      busy: [
        { start: at("2030-01-07T12:00:00Z"), end: at("2030-01-07T13:00:00Z") },
      ],
      durationMs,
      stepMs: 60 * MIN,
    });
    const s = starts(slots);
    expect(s[0]).toBe("00:00");
    expect(s).not.toContain("10:00"); // would overlap the 12:00 commitment
    expect(s).toContain("13:00");
    expect(s.at(-1)).toBe("23:00"); // 23:00 to 02:00 the next day
  });

  it("returns nothing when the day is fully blocked", () => {
    expect(
      generateSlots({
        windows: [day],
        busy: [day],
        durationMs: HOUR,
        stepMs: 30 * MIN,
      }),
    ).toEqual([]);
  });
});

describe("time zones", () => {
  const LA = "America/Los_Angeles";

  it("converts studio wall time to UTC in winter and summer", () => {
    expect(zonedTimeToUtc("2030-01-15", 10 * 60, LA).toISOString()).toBe(
      "2030-01-15T18:00:00.000Z",
    );
    expect(zonedTimeToUtc("2030-07-15", 10 * 60, LA).toISOString()).toBe(
      "2030-07-15T17:00:00.000Z",
    );
  });

  it("is correct on both DST changeover days", () => {
    // 2030-03-10: clocks jump 02:00 -> 03:00. 2030-11-03: 02:00 -> 01:00.
    expect(zonedTimeToUtc("2030-03-10", 10 * 60, LA).toISOString()).toBe(
      "2030-03-10T17:00:00.000Z",
    );
    expect(zonedTimeToUtc("2030-03-10", 0, LA).toISOString()).toBe(
      "2030-03-10T08:00:00.000Z",
    );
    expect(zonedTimeToUtc("2030-11-03", 10 * 60, LA).toISOString()).toBe(
      "2030-11-03T18:00:00.000Z",
    );
  });

  it("local days are 23 or 25 hours long on DST changeovers", () => {
    const span = (d: string) => {
      const b = localDayBounds(d, LA);
      return (b.end - b.start) / 3_600_000;
    };
    expect(span("2030-03-10")).toBe(23);
    expect(span("2030-11-03")).toBe(25);
    expect(span("2030-06-01")).toBe(24);
  });

  it("derives the studio-local date and weekday", () => {
    // 06:30 UTC is still the previous evening in Los Angeles.
    expect(dateInTz(new Date("2030-01-16T06:30:00Z"), LA)).toBe("2030-01-15");
    expect(weekdayOf("2030-01-15")).toBe(2); // Tuesday
    expect(addDays("2030-12-31", 1)).toBe("2031-01-01");
  });
});

describe("slotsWithAnyoneFree", () => {
  const day = {
    start: at("2030-01-07T10:00:00Z"),
    end: at("2030-01-07T13:00:00Z"),
  };
  const opts = { windows: [day], durationMs: HOUR, stepMs: HOUR };

  it("offers a slot when any one person is free and lists who", () => {
    const slots = slotsWithAnyoneFree(
      [
        {
          id: "a",
          busy: [
            {
              start: at("2030-01-07T10:00:00Z"),
              end: at("2030-01-07T11:00:00Z"),
            },
          ],
        },
        {
          id: "b",
          busy: [
            {
              start: at("2030-01-07T11:00:00Z"),
              end: at("2030-01-07T13:00:00Z"),
            },
          ],
        },
      ],
      opts,
    );
    expect(starts(slots)).toEqual(["10:00", "11:00", "12:00"]);
    expect(slots.map((s) => s.staffIds)).toEqual([["b"], ["a"], ["a"]]);
  });

  it("drops times when everyone is busy, and pads each person's own sessions", () => {
    const busy = [
      { start: at("2030-01-07T11:00:00Z"), end: at("2030-01-07T12:00:00Z") },
    ];
    const slots = slotsWithAnyoneFree(
      [
        { id: "a", busy },
        { id: "b", busy },
      ],
      opts,
      15 * MIN,
    );
    expect(starts(slots)).toEqual([]);
  });
});

describe("2-hour notice", () => {
  const tz = "America/Los_Angeles";
  // Studio-local times on an ordinary day, as "HH:MM" in Pacific time.
  const pacific = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return Number(zonedTimeToUtc("2030-01-08", h * 60 + m, tz));
  };
  const firstStart = (now: number) => {
    const day = localDayBounds("2030-01-08", tz);
    const [first] = generateSlots({
      windows: [{ start: day.start, end: day.end + 24 * HOUR }],
      busy: [],
      durationMs: 2 * HOUR,
      stepMs: SLOT_STEP_MINUTES * MIN,
      notBefore: now + MIN_NOTICE_MINUTES * MIN,
    });
    return new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      minute: "2-digit",
    }).format(first.start);
  };

  it("booking at 11:00am offers 1:00pm first, never 11 or 12", () => {
    expect(firstStart(pacific("11:00"))).toBe("1:00 PM");
  });

  it("booking a few minutes later moves to the next start after 2 hours", () => {
    expect(firstStart(pacific("11:05"))).toBe("1:30 PM");
    expect(firstStart(pacific("11:30"))).toBe("1:30 PM");
  });
});
