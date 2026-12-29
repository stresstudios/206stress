import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getSessionUser, isStaff, type SessionUser } from "./auth";
import type { Viewer } from "./delivery-rules";
import { r2Configured } from "./r2";
import { createAdminClient } from "./supabase/server";
import type { Booking, BookingFile } from "./types";

/** Shared checks for the file API routes. Each returns data or a response to send. */

export const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

export const notFound = () => json({ error: "not_found" }, 404);

/**
 * Signed-in caller, for routes that change something. Requests must come
 * from this site's own pages (same origin), so another site can't make a
 * signed-in client's browser start or finish uploads.
 */
export async function caller(
  request: NextRequest,
  { mutating }: { mutating: boolean },
): Promise<{ user: SessionUser; viewer: Viewer } | NextResponse> {
  if (mutating) {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host");
    if (!origin || !host || new URL(origin).host !== host)
      return json({ error: "bad_origin" }, 403);
  }
  if (!r2Configured()) return json({ error: "not_configured" }, 503);
  const user = await getSessionUser();
  if (!user) return json({ error: "unauthenticated" }, 401);
  return { user, viewer: { id: user.id, staff: isStaff(user) } };
}

export async function loadBooking(id: unknown): Promise<Booking | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const { data } = await createAdminClient()
    .from("bookings")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return (data as Booking | null) ?? null;
}

export async function loadFile(id: unknown): Promise<BookingFile | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const { data } = await createAdminClient()
    .from("booking_files")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return (data as BookingFile | null) ?? null;
}

/** The caller's own unfinished upload, or null. Same answer for "missing" and "not yours". */
export async function ownUpload(
  id: unknown,
  user: SessionUser,
): Promise<BookingFile | null> {
  const f = await loadFile(id);
  return f &&
    f.status === "uploading" &&
    f.uploaded_by === user.id &&
    f.upload_id
    ? f
    : null;
}
