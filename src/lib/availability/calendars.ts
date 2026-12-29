import type { CalendarConnection } from "../types";

type Conn = Pick<
  CalendarConnection,
  "user_id" | "check_conflicts" | "is_active"
>;

/**
 * The calendars to read busy times from, or null when someone required isn't
 * covered. Each staff member needs at least one calendar set to block
 * bookings, and every such calendar must be working: a broken one could be
 * hiding a conflict, so it fails closed until it's reconnected.
 */
export function conflictCalendarsFor<T extends Conn>(
  staffIds: string[],
  conns: T[],
): T[] | null {
  const chosen: T[] = [];
  for (const id of staffIds) {
    const mine = conns.filter((c) => c.user_id === id && c.check_conflicts);
    if (!mine.length || mine.some((c) => !c.is_active)) return null;
    chosen.push(...mine);
  }
  return chosen;
}

/** Whether one staff member's calendars currently let them be booked. */
export const calendarReady = (staffId: string, conns: Conn[]) =>
  conflictCalendarsFor([staffId], conns) !== null;
