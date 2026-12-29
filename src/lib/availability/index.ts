import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicEnv } from "../env";
import { CalendarUnavailableError, fetchBusy } from "../google/calendar";
import { maxHoursFor } from "../pricing";
import { conflictCalendarsFor } from "./calendars";
import { dateInTz, localDayBounds } from "../time";
import type { CalendarConnection, Service } from "../types";
import { slotsWithAnyoneFree, type Interval } from "./intervals";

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

interface StaffedAvailability extends Omit<AvailabilityResult, "slots"> {
  /** Each open slot with the team members free for all of it. */
  slots: { start: string; end: string; staffIds: string[] }[];
}

/**
 * Consolidated availability for one service on one studio-local date.
 * `hours` is the session length for hourly services and ignored otherwise.
 *
 * Each session needs one person from the service's team. For every team
 * member, busy time comes from two sources: every Google Calendar they've set
 * to block bookings (via Freebusy, with that account's own OAuth grant) and
 * sessions already held or confirmed for them here. A slot is offered when at
 * least one of them is free for all of it.
 *
 * The studio runs 24/7, so there are no opening hours: every start time on
 * the date (every SLOT_STEP_MINUTES from local midnight) is a candidate, and
 * a session may run past midnight into the next day.
 *
 * The engine fails closed per person: someone with no calendar set to block
 * bookings, or with one that needs reconnecting, is left out (their free time
 * can't be trusted). If nobody is left the day shows no slots, and if Google
 * cannot be reached the call throws (CalendarUnavailableError) rather than guess.
 */
export async function getAvailability(
  admin: SupabaseClient,
  serviceId: string,
  date: string,
  hours?: number,
  now: Date = new Date(),
): Promise<AvailabilityResult> {
  const result = await getStaffedAvailability(
    admin,
    serviceId,
    date,
    hours,
    now,
  );
  // Who is free stays on the server.
  return {
    ...result,
    slots: result.slots.map(({ start, end }) => ({ start, end })),
  };
}

async function getStaffedAvailability(
  admin: SupabaseClient,
  serviceId: string,
  date: string,
  hours: number | undefined,
  now: Date,
): Promise<StaffedAvailability> {
  const timeZone = publicEnv.studioTimezone;
  const empty = (reason: UnavailableReason): StaffedAvailability => ({
    date,
    timeZone,
    slots: [],
    reason,
  });

  const [serviceRes, staffRes] = await Promise.all([
    admin
      .from("services")
      .select("*")
      .eq("id", serviceId)
      .eq("is_active", true)
      .maybeSingle(),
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
  const conns = (connRows ?? []) as CalendarConnection[];
  const people = staffIds.flatMap((id) => {
    const calendars = conflictCalendarsFor([id], conns);
    return calendars ? [{ id, calendars }] : [];
  });
  if (!people.length) return empty("staff_calendar_unlinked");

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
    Promise.all(
      people.map(async (p) =>
        (
          await Promise.all(
            p.calendars.map((c) => fetchBusy(admin, c, from, to)),
          )
        ).flat(),
      ),
    ),
    admin.rpc("get_staff_busy", {
      p_staff: people.map((p) => p.id),
      p_from: from.toISOString(),
      p_to: to.toISOString(),
    }),
  ]);
  if (internal.error) throw new Error(internal.error.message);

  const internalRows = (internal.data ?? []) as {
    staff_id: string;
    starts_at: string;
    ends_at: string;
  }[];
  const slots = slotsWithAnyoneFree(
    people.map((p, i) => ({
      id: p.id,
      busy: [
        ...calendarBusy[i],
        ...internalRows
          .filter((r) => r.staff_id === p.id)
          .map((r) => ({
            start: Date.parse(r.starts_at),
            end: Date.parse(r.ends_at),
          })),
      ],
    })),
    {
      windows: [window],
      durationMs,
      stepMs: SLOT_STEP_MINUTES * 60_000,
      notBefore: now.getTime() + MIN_NOTICE_MINUTES * 60_000,
    },
    padMs,
  );

  return {
    date,
    timeZone,
    slots: slots.map((s) => ({
      start: new Date(s.start).toISOString(),
      end: new Date(s.end).toISOString(),
      staffIds: s.staffIds,
    })),
  };
}

/** Session length in minutes, or null if `hours` is outside what the service allows. */
function sessionMinutes(
  service: Service,
  hours: number | undefined,
): number | null {
  if (service.pricing !== "hourly") return service.duration_minutes;
  if (!hours || !Number.isInteger(hours)) return null;
  if (hours < service.min_hours || hours > maxHoursFor(service)) return null;
  return hours * 60;
}

/**
 * Re-checks a specific start time against live calendars before holding it.
 * Returns the team members free for the whole session (empty if none).
 */
export async function freeStaffAt(
  admin: SupabaseClient,
  serviceId: string,
  startsAt: Date,
  hours?: number,
): Promise<string[]> {
  const date = dateInTz(startsAt, publicEnv.studioTimezone);
  const { slots } = await getStaffedAvailability(
    admin,
    serviceId,
    date,
    hours,
    new Date(),
  );
  return (
    slots.find((s) => Date.parse(s.start) === startsAt.getTime())?.staffIds ??
    []
  );
}

export type GoogleCheck = "free" | "busy" | "no_calendar" | "unavailable";

/**
 * Whether one team member's Google Calendars are clear from start to end,
 * with padMs of breathing room either side. Used when someone is put on a
 * session by hand (taking an offered session, an admin's cash booking).
 * Sessions booked here are checked by the database, not by this.
 */
export async function googleCheck(
  admin: SupabaseClient,
  staffId: string,
  start: number,
  end: number,
  padMs = 0,
): Promise<GoogleCheck> {
  const { data: conns, error } = await admin
    .from("calendar_connections")
    .select("*")
    .eq("user_id", staffId)
    .eq("check_conflicts", true);
  if (error) throw new Error(error.message);
  const calendars = conflictCalendarsFor(
    [staffId],
    (conns ?? []) as CalendarConnection[],
  );
  if (!calendars) return "no_calendar";
  try {
    const busy = (
      await Promise.all(
        calendars.map((c) =>
          fetchBusy(admin, c, new Date(start - padMs), new Date(end + padMs)),
        ),
      )
    ).flat();
    return busy.some((b) => b.start < end + padMs && b.end > start - padMs)
      ? "busy"
      : "free";
  } catch (err) {
    if (err instanceof CalendarUnavailableError) return "unavailable";
    throw err;
  }
}
