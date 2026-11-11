import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBookingDetails } from "./bookings";
import { publicEnv } from "./env";
import { addDays, zonedTimeToUtc } from "./time";
import type { Booking } from "./types";

/** Confirmed sessions starting on a studio-local date, in start order. */
export async function sessionsOn(admin: SupabaseClient, date: string) {
  const tz = publicEnv.studioTimezone;
  const { data, error } = await admin
    .from("bookings")
    .select("*")
    .eq("status", "confirmed")
    .gte("starts_at", zonedTimeToUtc(date, 0, tz).toISOString())
    .lt("starts_at", zonedTimeToUtc(addDays(date, 1), 0, tz).toISOString())
    .order("starts_at");
  if (error) throw new Error(error.message);
  return loadBookingDetails(admin, (data ?? []) as Booking[]);
}

export function longDate(date: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(`${date}T00:00:00Z`));
}
