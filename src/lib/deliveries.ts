import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBookingDetail } from "./bookings";
import {
  DOWNLOADED_GRACE_HOURS,
  finalsUnlocked,
  PRESSURE_GRACE_HOURS,
  RETENTION_DAYS,
  STORAGE_CAP_BYTES,
} from "./delivery-rules";
import { emailCustomer } from "./email/customer";
import { filesReadyEmail } from "./email/templates";
import { abortMultipartUpload, deleteObject, r2Configured } from "./r2";
import { notifyFilesReady } from "./team-alerts";
import type { BookingFile, BookingLink } from "./types";

/** Every delivery file on these bookings, newest first, grouped by booking. */
export async function loadFiles(
  admin: SupabaseClient,
  bookingIds: string[],
): Promise<Map<string, BookingFile[]>> {
  const byBooking = new Map<string, BookingFile[]>();
  if (!bookingIds.length) return byBooking;
  const { data, error } = await admin
    .from("booking_files")
    .select("*")
    .in("booking_id", bookingIds)
    .neq("status", "uploading")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  for (const f of (data ?? []) as BookingFile[]) {
    byBooking.set(f.booking_id, [...(byBooking.get(f.booking_id) ?? []), f]);
  }
  return byBooking;
}

/** Links clients sent instead of uploading, newest first, by booking. */
export async function loadLinks(
  admin: SupabaseClient,
  bookingIds: string[],
): Promise<Map<string, BookingLink[]>> {
  const byBooking = new Map<string, BookingLink[]>();
  if (!bookingIds.length) return byBooking;
  const { data, error } = await admin
    .from("booking_links")
    .select("*")
    .in("booking_id", bookingIds)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  for (const l of (data ?? []) as BookingLink[]) {
    byBooking.set(l.booking_id, [...(byBooking.get(l.booking_id) ?? []), l]);
  }
  return byBooking;
}

/** Deletes a file from R2 and marks it removed. The row stays for the client to see. */
export async function removeFile(
  admin: SupabaseClient,
  f: BookingFile,
): Promise<void> {
  if (f.status === "uploading" && f.upload_id) {
    await abortMultipartUpload(f.r2_key, f.upload_id).catch(() => undefined);
    await admin.from("booking_files").delete().eq("id", f.id);
    return;
  }
  await deleteObject(f.r2_key);
  await admin
    .from("booking_files")
    .update({
      status: "removed",
      removed_at: new Date().toISOString(),
      upload_id: null,
    })
    .eq("id", f.id);
}

/**
 * Makes room for an upload of `size` bytes under the storage cap by clearing
 * files clients have already downloaded, oldest download first. Returns
 * false if there still isn't room.
 */
export async function makeRoomFor(
  admin: SupabaseClient,
  size: number,
): Promise<boolean> {
  const { data: used, error } = await admin.rpc("delivery_storage_bytes");
  if (error) throw new Error(error.message);
  const shortBy = Number(used) + size - STORAGE_CAP_BYTES;
  if (shortBy <= 0) return true;

  const { data: clearable, error: listErr } = await admin.rpc(
    "files_to_clear",
    {
      p_needed: shortBy,
      p_min_age: `${PRESSURE_GRACE_HOURS} hours`,
    },
  );
  if (listErr) throw new Error(listErr.message);
  const files = (clearable ?? []) as BookingFile[];
  const freed = files.reduce((n, f) => n + f.size_bytes, 0);
  if (freed < shortBy) return false;
  for (const f of files) {
    await removeFile(admin, f);
    console.log(
      `[deliveries] cleared ${f.id} (${f.size_bytes} bytes) to make room`,
    );
  }
  return true;
}

/**
 * Daily housekeeping: clears files downloaded more than the grace period
 * ago, marks files past R2's lifecycle rule as removed, and drops uploads
 * that were never finished.
 */
export async function cleanUpDeliveries(admin: SupabaseClient) {
  if (!r2Configured()) return { cleared: 0, expired: 0, abandoned: 0 };
  const hoursAgo = (h: number) =>
    new Date(Date.now() - h * 3_600_000).toISOString();

  const [downloaded, expired, abandoned] = await Promise.all([
    admin
      .from("booking_files")
      .select("*")
      .eq("status", "ready")
      .in("kind", ["preview", "final"])
      .lt("downloaded_at", hoursAgo(DOWNLOADED_GRACE_HOURS))
      .limit(500),
    admin
      .from("booking_files")
      .select("*")
      .eq("status", "ready")
      .lt("created_at", hoursAgo(RETENTION_DAYS * 24))
      .limit(500),
    admin
      .from("booking_files")
      .select("*")
      .eq("status", "uploading")
      .lt("created_at", hoursAgo(7 * 24))
      .limit(500),
  ]);
  const run = async (rows: BookingFile[] | null) => {
    let n = 0;
    for (const f of rows ?? []) {
      try {
        await removeFile(admin, f);
        n++;
      } catch (err) {
        console.error("[deliveries] cleanup failed", f.id, err);
      }
    }
    return n;
  };
  return {
    cleared: await run(downloaded.data as BookingFile[] | null),
    expired: await run(expired.data as BookingFile[] | null),
    abandoned: await run(abandoned.data as BookingFile[] | null),
  };
}

/**
 * Tells the client their finals are ready, once per batch: when a booking
 * with finished finals becomes unlocked, or new finals land on one that
 * already is. Safe to call after any payment or upload.
 */
export async function notifyIfFilesReady(
  admin: SupabaseClient,
  bookingId: string,
): Promise<void> {
  const detail = await loadBookingDetail(admin, bookingId);
  if (!detail || !finalsUnlocked(detail.booking)) return;
  const { data: claimed, error } = await admin.rpc("claim_files_ready_notice", {
    p_booking: bookingId,
  });
  if (error) throw new Error(error.message);
  if (!claimed) return;

  const { count } = await admin
    .from("booking_files")
    .select("id", { count: "exact", head: true })
    .eq("booking_id", bookingId)
    .eq("kind", "final")
    .eq("status", "ready");
  const results = await Promise.allSettled([
    emailCustomer(
      admin,
      detail,
      "files_ready",
      filesReadyEmail,
      new Date().toISOString(),
    ),
    notifyFilesReady(detail, count ?? 0),
  ]);
  for (const r of results) {
    if (r.status === "rejected")
      console.error(
        "[deliveries] files-ready notice failed",
        bookingId,
        r.reason,
      );
  }
}
