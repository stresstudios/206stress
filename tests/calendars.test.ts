import { describe, expect, it } from "vitest";
import { calendarReady, conflictCalendarsFor } from "@/lib/availability/calendars";
import { calendarScopes, EVENTS_SCOPE, FREEBUSY_SCOPE } from "@/lib/google/oauth";
import { safeReturnPath } from "@/lib/google/return-path";
import { sessionEventId } from "@/lib/google/calendar";

const conn = (user_id: string, over: { check_conflicts?: boolean; is_active?: boolean } = {}) => ({
  user_id,
  check_conflicts: true,
  is_active: true,
  team_only: false,
  ...over,
});

describe("conflictCalendarsFor", () => {
  it("uses every blocking calendar of every required person", () => {
    const conns = [conn("a"), conn("a"), conn("b"), conn("b", { check_conflicts: false })];
    expect(conflictCalendarsFor(["a", "b"], conns)).toHaveLength(3);
  });

  it("fails closed when someone has no blocking calendar", () => {
    expect(conflictCalendarsFor(["a", "b"], [conn("a"), conn("b", { check_conflicts: false })])).toBeNull();
    expect(conflictCalendarsFor(["a"], [])).toBeNull();
  });

  it("fails closed when one blocking calendar is broken, even if another works", () => {
    expect(conflictCalendarsFor(["a"], [conn("a"), conn("a", { is_active: false })])).toBeNull();
  });

  it("ignores broken calendars that don't block bookings", () => {
    const conns = [conn("a"), conn("a", { check_conflicts: false, is_active: false })];
    expect(calendarReady("a", conns)).toBe(true);
  });
});

describe("Google Calendar helpers", () => {
  it("asks customers for events only and staff for free/busy too", () => {
    expect(calendarScopes(false)).toContain(EVENTS_SCOPE);
    expect(calendarScopes(false)).not.toContain(FREEBUSY_SCOPE);
    expect(calendarScopes(true)).toEqual(expect.arrayContaining([EVENTS_SCOPE, FREEBUSY_SCOPE]));
  });

  it("only returns to known pages", () => {
    expect(safeReturnPath("/admin")).toBe("/admin");
    expect(safeReturnPath("https://evil.example")).toBe("/account");
    expect(safeReturnPath("//evil.example")).toBe("/account");
    expect(safeReturnPath(null)).toBe("/account");
  });

  it("builds a stable, valid event id per booking and person", () => {
    const id = sessionEventId(
      "11111111-2222-3333-4444-555555555555",
      "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    );
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
    expect(id).not.toBe(
      sessionEventId("11111111-2222-3333-4444-555555555555", "ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee"),
    );
  });
});
