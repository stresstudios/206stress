import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicEnv } from "../env";
import { fetchBusy } from "../google/calendar";
import { maxHoursFor } from "../pricing";
import { conflictCalendarsFor } from "./calendars";
import { dateInTz, localDayBounds } from "../time";
import type { CalendarConnection, Service } from "../types";
import { consolidateBusy, generateSlots, type Interval } from "./intervals";

/** Gap between offered start times. */
export const SLOT_STEP_MINUTES = 30;
/** Bookings must be made at least this far ahead. */
export const MIN_NOTICE_MINUTES = 120;
/** How far ahead the public calendar opens. */
export const MAX_ADVANCE_DAYS = 90;

export type UnavailableReason =
  | "service_not_found"
  | "not_schedulable"
  | "invalid_hours"
  | "no_staff_assigned"
  | "staff_calendar_unlinked";

export interface AvailabilityResult {
  date: string;
  timeZone: string;
  slots: { start: string; end: string }[];
  /** Set when the day has no slots for a structural reason. */
  reason?: UnavailableReason;
}

/**
 * Consolidated availability for one service on one studio-local date.
 * `hours` is the session length for hourly services and ignored otherwise.
 *
 * For every staff member the service requires, busy time is gathered from two
 * sources: every Google Calendar they've set to block bookings (via Freebusy,
 * with that account's own OAuth grant) and bookings already held or confirmed in this platform. All of it is
 * unioned into one busy list, and a slot is offered only if it avoids that
 * union entirely, i.e. only when every required person is free.
 *
 * The studio runs 24/7, so there are no opening hours: every start time on
 * the date (every SLOT_STEP_MINUTES from local midnight) is a candidate, and
 * a session may run past midnight into the next day.
 *
 * The engine fails closed: if any required person has no calendar set to
 * block bookings, or one of theirs needs reconnecting, the day shows no slots, and if Google cannot be reached the call throws
 * (CalendarUnavailableError) rather than guess.
 */
export async function getAvailability(
  admin: SupabaseClient,
  serviceId: string,
  date: string,
  hours?: number,
  now: Date = new Date(),
): Promise<AvailabilityResult> {
  const timeZone = publicEnv.studioTimezone;
  const empty = (reason: UnavailableReason): AvailabilityResult => ({
    date,
    timeZone,
    slots: [],
    reason,
  });

  const [serviceRes, staffRes] = await Promise.all([
    admin.from("services").select("*").eq("id", serviceId).eq("is_active", true).maybeSingle(),
    admin.from("service_staff").select("staff_id").eq("service_id", serviceId),
  ]);
  for (const r of [serviceRes, staffRes]) {
    if (r.error) throw new Error(r.error.message);
  }

  const service = serviceRes.data as Service | null;
  if (!service) return empty("service_not_found");
  if (service.scheduling !== "slot") return empty("not_schedulable");
  const durationMinutes = sessionMinutes(service, hours);
  if (durationMinutes === null) return empty("invalid_hours");

  let staffIds = (staffRes.data ?? []).map((r) => r.staff_id as string);
  if (staffIds.length) {
    const { data: active, error } = await admin
      .from("profiles")
      .select("id")
      .in("id", staffIds)
      .eq("is_active", true);
    if (error) throw new Error(error.message);
    staffIds = (active ?? []).map((p) => p.id as string);
  }
  if (!staffIds.length) return empty("no_staff_assigned");

  const { data: connRows, error: connErr } = await admin
    .from("calendar_connections")
    .select("*")
    .in("user_id", staffIds)
    .eq("check_conflicts", true);
  if (connErr) throw new Error(connErr.message);
  const connections = conflictCalendarsFor(staffIds, (connRows ?? []) as CalendarConnection[]);
  if (!connections) return empty("staff_calendar_unlinked");

  const durationMs = durationMinutes * 60_000;
  const day = localDayBounds(date, timeZone);
  // Starts must fall on this date, but the session may end tomorrow. The
  // window's end is the latest end time that still has a start before
  // midnight (generateSlots requires start + duration <= end).
  const window: Interval = { start: day.start, end: day.end - 1 + durationMs };
  const padMs = service.buffer_minutes * 60_000;
  // Look slightly beyond the window so buffers around neighbouring events
  // are still respected.
  const from = new Date(window.start - padMs);
  const to = new Date(window.end + padMs);

  const [calendarBusy, internal] = await Promise.all([
    // One Freebusy call per connected account, in parallel, each with its own token.
    Promise.all(connections.map((c) => fetchBusy(admin, c, from, to))),
    admin.rpc("get_staff_busy", {
      p_staff: staffIds,
      p_from: from.toISOString(),
      p_to: to.toISOString(),
    }),
  ]);
  if (internal.error) throw new Error(internal.error.message);

  const internalBusy: Interval[] = (
    (internal.data ?? []) as { starts_at: string; ends_at: string }[]
  ).map((r) => ({ start: Date.parse(r.starts_at), end: Date.parse(r.ends_at) }));

  const slots = generateSlots({
    windows: [window],
    busy: consolidateBusy([...calendarBusy, internalBusy], padMs),
    durationMs,
    stepMs: SLOT_STEP_MINUTES * 60_000,
    notBefore: now.getTime() + MIN_NOTICE_MINUTES * 60_000,
  });

  return {
    date,
    timeZone,
    slots: slots.map((s) => ({
      start: new Date(s.start).toISOString(),
      end: new Date(s.end).toISOString(),
    })),
  };
}

/** Session length in minutes, or null if `hours` is outside what the service allows. */
function sessionMinutes(service: Service, hours: number | undefined): number | null {
  if (service.pricing !== "hourly") return service.duration_minutes;
  if (!hours || !Number.isInteger(hours)) return null;
  if (hours < service.min_hours || hours > maxHoursFor(service)) return null;
  return hours * 60;
}

/** Re-checks a specific start time against live calendars before holding it. */
export async function isSlotAvailable(
  admin: SupabaseClient,
  serviceId: string,
  startsAt: Date,
  hours?: number,
): Promise<boolean> {
  const date = dateInTz(startsAt, publicEnv.studioTimezone);
  const { slots } = await getAvailability(admin, serviceId, date, hours);
  return slots.some((s) => Date.parse(s.start) === startsAt.getTime());
}
