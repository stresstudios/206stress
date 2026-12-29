import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getSessionUser, isStaff, type SessionUser } from "./auth";
import type { Viewer } from "./delivery-rules";
import { serverEnv } from "./env";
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
/** Hosts this site is served from: the request's own, and APP_URL's (with and without www). */
function siteHosts(request: NextRequest): Set<string> {
  const hosts = new Set<string>();
  for (const h of [
    request.headers.get("x-forwarded-host"),
    request.headers.get("host"),
  ])
    for (const part of (h ?? "").split(","))
      if (part.trim()) hosts.add(part.trim().toLowerCase());
  try {
    const app = new URL(serverEnv.appUrl).host.toLowerCase();
    hosts.add(app);
    hosts.add(app.startsWith("www.") ? app.slice(4) : `www.${app}`);
  } catch {
    // APP_URL unset: rely on the request's own host.
  }
  return hosts;
}

/** A refusal, logged so the reason shows in Vercel's logs. */
export function refuse(
  request: NextRequest,
  error: string,
  status: number,
  detail?: string,
) {
  console.warn(
    `[files] ${request.method} ${request.nextUrl.pathname} refused: ${error}${detail ? ` (${detail})` : ""}`,
  );
  return json({ error }, status);
}

export async function caller(
  request: NextRequest,
  { mutating }: { mutating: boolean },
): Promise<{ user: SessionUser; viewer: Viewer } | NextResponse> {
  if (mutating) {
    const origin = request.headers.get("origin");
    let originHost = "";
    try {
      originHost = origin ? new URL(origin).host.toLowerCase() : "";
    } catch {
      // Malformed Origin: refused below.
    }
    const hosts = siteHosts(request);
    if (!originHost || !hosts.has(originHost))
      return refuse(
        request,
        "bad_origin",
        403,
        `origin=${origin} hosts=${[...hosts].join("|")}`,
      );
  }
  if (!r2Configured()) return refuse(request, "not_configured", 503);
  const user = await getSessionUser();
  if (!user) return refuse(request, "unauthenticated", 401);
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
