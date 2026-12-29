import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, encryptSecret } from "../crypto";
import type { Interval } from "../availability/intervals";
import type { CalendarConnection } from "../types";
import { GoogleAuthError, refreshAccessToken } from "./oauth";

const API = "https://www.googleapis.com/calendar/v3";

/** Thrown when a calendar cannot be read; availability fails closed. */
export class CalendarUnavailableError extends Error {
  constructor(
    public userId: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * A usable access token for this connection, refreshing and persisting it
 * when the cached one is missing or about to expire. A revoked grant
 * deactivates the connection so its owner is prompted to reconnect it.
 */
export async function getAccessToken(
  admin: SupabaseClient,
  conn: CalendarConnection,
): Promise<string> {
  const expiresAt = conn.access_token_expires_at
    ? Date.parse(conn.access_token_expires_at)
    : 0;
  if (conn.access_token_enc && expiresAt - Date.now() > 60_000) {
    return decryptSecret(conn.access_token_enc);
  }

  try {
    const tokens = await refreshAccessToken(
      decryptSecret(conn.refresh_token_enc),
    );
    await admin
      .from("calendar_connections")
      .update({
        access_token_enc: encryptSecret(tokens.access_token),
        access_token_expires_at: new Date(
          Date.now() + tokens.expires_in * 1000,
        ).toISOString(),
        last_error: null,
      })
      .eq("id", conn.id);
    return tokens.access_token;
  } catch (err) {
    const revoked =
      err instanceof GoogleAuthError && err.code === "invalid_grant";
    await admin
      .from("calendar_connections")
      .update({
        last_error: err instanceof Error ? err.message : String(err),
        ...(revoked ? { is_active: false } : {}),
      })
      .eq("id", conn.id);
    throw new CalendarUnavailableError(
      conn.user_id,
      revoked
        ? "Google access was revoked; calendar must be re-linked"
        : "Token refresh failed",
    );
  }
}

/** Busy blocks across the calendars selected on one connection. */
export async function fetchBusy(
  admin: SupabaseClient,
  conn: CalendarConnection,
  from: Date,
  to: Date,
): Promise<Interval[]> {
  const token = await getAccessToken(admin, conn);
  const res = await fetch(`${API}/freeBusy`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      items: conn.calendar_ids.map((id) => ({ id })),
    }),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new CalendarUnavailableError(
      conn.user_id,
      `Google freeBusy returned ${res.status}`,
    );
  }

  const json = (await res.json()) as {
    calendars?: Record<
      string,
      { busy?: { start: string; end: string }[]; errors?: { reason: string }[] }
    >;
  };

  const busy: Interval[] = [];
  for (const id of conn.calendar_ids) {
    const cal = json.calendars?.[id];
    // A calendar we cannot read might be hiding a conflict, so treat a
    // partial answer as no answer.
    if (!cal || cal.errors?.length) {
      throw new CalendarUnavailableError(
        conn.user_id,
        `Calendar ${id} unreadable: ${cal?.errors?.[0]?.reason ?? "missing from response"}`,
      );
    }
    for (const b of cal.busy ?? []) {
      busy.push({ start: Date.parse(b.start), end: Date.parse(b.end) });
    }
  }
  return busy;
}

export interface SessionEvent {
  bookingId: string;
  summary: string;
  description: string;
  location?: string;
  startsAt: string;
  endsAt: string;
}

/** Same id on every retry, so an event is never added twice. */
export function sessionEventId(bookingId: string, userId: string): string {
  // Google event ids are base32hex; UUID hex digits are a subset of that.
  return `${bookingId}${userId}`.replace(/-/g, "");
}

/**
 * Puts a confirmed session on the connected account's primary calendar. The
 * event id is derived from the booking and the calendar owner, so retries
 * (and re-linking the same account) cannot duplicate it.
 */
export async function createSessionEvent(
  admin: SupabaseClient,
  conn: CalendarConnection,
  ev: SessionEvent,
): Promise<string> {
  const token = await getAccessToken(admin, conn);
  const id = sessionEventId(ev.bookingId, conn.user_id);
  const res = await fetch(`${API}/calendars/primary/events`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      id,
      summary: ev.summary,
      description: ev.description,
      ...(ev.location ? { location: ev.location } : {}),
      start: { dateTime: ev.startsAt },
      end: { dateTime: ev.endsAt },
    }),
    cache: "no-store",
  });
  // 409 = this event already exists from an earlier attempt.
  if (!res.ok && res.status !== 409) {
    throw new Error(`Google events.insert returned ${res.status}`);
  }
  return id;
}

/**
 * Removes a session from a connected calendar, e.g. when it is cancelled.
 * Already gone (deleted by hand, or never added) counts as done.
 */
export async function deleteSessionEvent(
  admin: SupabaseClient,
  conn: CalendarConnection,
  bookingId: string,
): Promise<void> {
  const token = await getAccessToken(admin, conn);
  const id = sessionEventId(bookingId, conn.user_id);
  const res = await fetch(`${API}/calendars/primary/events/${id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw new Error(`Google events.delete returned ${res.status}`);
  }
}
