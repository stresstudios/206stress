import type { Booking, BookingFile, FileKind } from "./types";

/**
 * Who may upload and download which delivery files, and when finals unlock.
 * Pure functions, so the rules are the same everywhere and can be tested.
 */

/** The R2 lifecycle rule deletes every object this many days after upload. */
export const RETENTION_DAYS = 90;
/** Cloudflare R2's free storage. */
export const STORAGE_LIMIT_BYTES = 10_000_000_000;
/** New uploads are refused past this, leaving headroom under the limit. */
export const STORAGE_CAP_BYTES = 9_500_000_000;
/** Downloaded files are cleared by the daily job this long after the first download. */
export const DOWNLOADED_GRACE_HOURS = 72;
/** When space is needed for an upload, files downloaded at least this long ago can go. */
export const PRESSURE_GRACE_HOURS = 6;

const MIB = 1024 ** 2;
/** Largest single file. Both fit under the storage cap. */
export const MAX_STAFF_UPLOAD_BYTES = 9_000_000_000;
export const MAX_CLIENT_UPLOAD_BYTES = 5_000_000_000;

export const KIND_LABEL: Record<FileKind, string> = {
  preview: "Preview",
  final: "Final",
  client: "From the client",
};

type Lockable = Pick<
  Booking,
  | "status"
  | "pay_in_person"
  | "quote_required"
  | "balance_cents"
  | "files_released_at"
> & { paid_in_person_at?: string | null };

const active = (b: Pick<Booking, "status">) =>
  b.status === "confirmed" || b.status === "completed";

/**
 * Finals unlock once the booking is paid off: nothing left to pay and no
 * quote still waiting for a price. Cash bookings unlock when staff mark
 * them paid at the studio, or an admin releases the files early.
 */
export function finalsUnlocked(b: Lockable): boolean {
  if (!active(b)) return false;
  if (b.pay_in_person)
    return b.files_released_at !== null || Boolean(b.paid_in_person_at);
  return !b.quote_required && b.balance_cents <= 0;
}

/** Why finals are still locked, for the client, or null when they aren't. */
export function lockReason(
  b: Lockable,
): "pay" | "quote" | "release" | "inactive" | null {
  if (finalsUnlocked(b)) return null;
  if (!active(b)) return "inactive";
  if (b.pay_in_person) return "release";
  return b.quote_required ? "quote" : "pay";
}

/** When R2's lifecycle rule deletes the file. */
export const expiresAt = (f: Pick<BookingFile, "created_at">) =>
  new Date(Date.parse(f.created_at) + RETENTION_DAYS * 86_400_000);

export const isAvailable = (
  f: Pick<BookingFile, "status" | "created_at">,
  now = new Date(),
) => f.status === "ready" && expiresAt(f) > now;

export interface Viewer {
  id: string;
  staff: boolean;
}

type Owned = Lockable & Pick<Booking, "customer_id">;

/** May this person download this file right now? */
export function canDownload(
  viewer: Viewer,
  b: Owned,
  f: BookingFile,
  now = new Date(),
): boolean {
  if (!isAvailable(f, now)) return false;
  if (viewer.staff) return true;
  if (b.customer_id !== viewer.id || !active(b)) return false;
  return f.kind === "final" ? finalsUnlocked(b) : true;
}

/** May this person upload this kind of file to this booking? */
export function canUpload(viewer: Viewer, b: Owned, kind: FileKind): boolean {
  if (!active(b)) return false;
  // Stems and references: whoever booked it, even if they're also on the team.
  if (kind === "client") return b.customer_id === viewer.id;
  return viewer.staff;
}

export const maxUploadBytes = (viewer: Viewer) =>
  viewer.staff ? MAX_STAFF_UPLOAD_BYTES : MAX_CLIENT_UPLOAD_BYTES;

/**
 * Multipart part size: 16 MiB, or bigger for huge files so they fit in
 * R2's 10,000-part limit. Every part but the last must be the same size.
 */
export function partSizeFor(size: number): number {
  return Math.max(16 * MIB, Math.ceil(size / 9_000 / MIB) * MIB);
}

export const partCount = (size: number, partSize: number) =>
  Math.max(1, Math.ceil(size / partSize));

/** A file name that is safe inside an R2 key. The real name is kept in the database. */
export function storedName(fileName: string): string {
  const cleaned = fileName
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._]+/, "")
    .slice(-120);
  return cleaned || "file";
}

export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes;
  let i = -1;
  do {
    n /= 1000;
    i++;
  } while (n >= 1000 && i < units.length - 1);
  return `${n.toFixed(n >= 100 ? 0 : 1)} ${units[i]}`;
}
