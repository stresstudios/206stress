import { dateInTz } from "../time";

/**
 * Distribution: types and the rules for releases. Plain functions, shared
 * by the pages, the server actions and the tests.
 */

export const STATUSES = [
  "draft",
  "submitted",
  "changes_requested",
  "approved",
  "delivered",
  "live",
] as const;
export type ReleaseStatus = (typeof STATUSES)[number];

export const STATUS_LABEL: Record<ReleaseStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  changes_requested: "Changes requested",
  approved: "Approved",
  delivered: "Delivered",
  live: "Live",
};

export const RELEASE_TYPES = ["single", "ep", "album"] as const;
export type ReleaseType = (typeof RELEASE_TYPES)[number];
export const TYPE_LABEL: Record<ReleaseType, string> = {
  single: "Single",
  ep: "EP",
  album: "Album",
};

export interface Split {
  name: string;
  email: string;
  role: string;
  /** Percent, up to two decimals. */
  share: number;
}

export interface Release {
  id: string;
  owner_id: string;
  status: ReleaseStatus;
  title: string;
  version: string;
  artists: string[];
  label: string;
  release_type: ReleaseType;
  genre: string;
  language: string;
  release_date: string | null;
  c_line: string;
  p_line: string;
  upc: string;
  splits: Split[];
  changes_note: string;
  submitted_at: string | null;
  approved_at: string | null;
  delivered_at: string | null;
  live_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Track {
  id: string;
  release_id: string;
  position: number;
  title: string;
  version: string;
  artists: string[];
  writers: string[];
  producers: string[];
  isrc: string;
  explicit: boolean;
  lyrics: string;
}

export interface DistroFile {
  id: string;
  release_id: string;
  track_id: string | null;
  kind: "audio" | "artwork";
  r2_key: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  upload_id: string | null;
  status: "uploading" | "ready" | "removed";
  meta: Record<string, unknown>;
  uploaded_by: string;
  created_at: string;
  completed_at: string | null;
}

export interface DistroViewer {
  id: string;
  admin: boolean;
  /** Has distro access (the flag an admin sets). */
  distro: boolean;
}

/** Statuses where the artist can still change the release. */
export const ARTIST_EDITABLE: ReleaseStatus[] = ["draft", "changes_requested"];

export function canView(v: DistroViewer, r: Pick<Release, "owner_id">) {
  return v.admin || (v.distro && r.owner_id === v.id);
}

export function canEdit(
  v: DistroViewer,
  r: Pick<Release, "owner_id" | "status">,
) {
  if (v.admin) return true;
  return canView(v, r) && ARTIST_EDITABLE.includes(r.status);
}

/** What an admin can move a release to from each status. */
export const ADMIN_MOVES: Record<ReleaseStatus, ReleaseStatus[]> = {
  draft: [],
  submitted: ["approved", "changes_requested"],
  changes_requested: ["approved"],
  approved: ["delivered", "changes_requested"],
  delivered: ["live"],
  live: [],
};

/** "A, B; C" or one per line, into a clean list of names. */
export function parseNames(input: string): string[] {
  return input
    .split(/[,\n;]/)
    .map((s) => s.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .slice(0, 30);
}

/** ISRC without dashes or spaces, upper case: CC-XXX-YY-NNNNN → CCXXXYYNNNNN. */
export const normalizeIsrc = (s: string) =>
  s.replace(/[\s-]/g, "").toUpperCase();
export const validIsrc = (s: string) => /^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(s);

/** A UPC-A (12 digits) or EAN-13 (13 digits) with a correct check digit. */
export function validUpc(s: string): boolean {
  if (!/^(\d{12}|\d{13})$/.test(s)) return false;
  const digits = s.split("").map(Number);
  const check = digits.pop()!;
  const sum = digits
    .reverse()
    .reduce((n, d, i) => n + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

export const splitsTotal = (splits: Split[]) =>
  Math.round(splits.reduce((n, s) => n + (Number(s.share) || 0), 0) * 100) /
  100;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Problems with the splits, or an empty list. */
export function splitProblems(splits: Split[]): string[] {
  const out: string[] = [];
  if (!splits.length)
    out.push("Add at least one split (who gets paid, and what share).");
  splits.forEach((s, i) => {
    const n = `Split ${i + 1}`;
    if (!s.name.trim()) out.push(`${n} needs a name.`);
    if (!(s.share > 0)) out.push(`${n} needs a share above 0%.`);
    if (s.email && !EMAIL.test(s.email))
      out.push(`${n} has an email that doesn't look right.`);
  });
  const total = splitsTotal(splits);
  if (splits.length && total !== 100)
    out.push(`Splits add up to ${total}%. They must add up to exactly 100%.`);
  return out;
}

const ready = (f: DistroFile) => f.status === "ready";

/**
 * Everything that must be fixed before the release can be submitted (or
 * approved). An empty list means it's complete.
 */
export function submitProblems(
  r: Release,
  tracks: Track[],
  files: DistroFile[],
): string[] {
  const out: string[] = [];
  if (!r.title.trim()) out.push("Add the release title.");
  if (!r.artists.length) out.push("Add the release's main artist.");
  if (!r.label.trim())
    out.push("Add the label (your own name is fine if you have no label).");
  if (!r.genre.trim()) out.push("Choose a genre.");
  if (!r.language.trim()) out.push("Choose the language.");
  if (!r.release_date) out.push("Choose a release date.");
  if (!r.c_line.trim())
    out.push("Add the © line (year and owner of the artwork and release).");
  if (!r.p_line.trim())
    out.push("Add the ℗ line (year and owner of the sound recordings).");
  if (r.upc && !validUpc(r.upc))
    out.push("The UPC isn't valid. Leave it blank and one will be assigned.");
  if (!files.some((f) => f.kind === "artwork" && ready(f)))
    out.push("Upload the cover art.");
  if (!tracks.length) out.push("Add at least one track.");
  for (const t of tracks) {
    const n = `Track ${t.position}${t.title ? ` (${t.title})` : ""}`;
    if (!t.title.trim()) out.push(`${n} needs a title.`);
    if (!t.artists.length) out.push(`${n} needs at least one artist.`);
    if (!t.writers.length) out.push(`${n} needs at least one songwriter.`);
    if (t.isrc && !validIsrc(t.isrc))
      out.push(
        `${n} has an ISRC that isn't valid. Leave it blank and one will be assigned.`,
      );
    if (
      !files.some((f) => f.kind === "audio" && f.track_id === t.id && ready(f))
    )
      out.push(`${n} needs its audio file.`);
  }
  out.push(...splitProblems(r.splits));
  return out;
}

/** Things worth a second look that don't block submitting. */
export function releaseWarnings(
  r: Release,
  tracks: Track[],
  now = new Date(),
): string[] {
  const out: string[] = [];
  const date = releaseDateWarning(r.release_date, now);
  if (date) out.push(date);
  const n = tracks.length;
  if (r.release_type === "single" && n > 3)
    out.push(`Singles usually have 1 to 3 tracks; this one has ${n}.`);
  if (r.release_type === "ep" && (n < 2 || n > 6))
    out.push(`EPs usually have 2 to 6 tracks; this one has ${n}.`);
  if (r.release_type === "album" && n < 7)
    out.push(`Albums usually have 7 or more tracks; this one has ${n}.`);
  return out;
}

/** Days Symphonic needs before release to deliver to stores and pitch. */
export const LEAD_DAYS = 21;

/** Calendar days from today in the studio's time zone to the release date. */
export function daysUntil(
  date: string,
  now = new Date(),
  timeZone = "America/Los_Angeles",
): number {
  const today = Date.parse(`${dateInTz(now, timeZone)}T00:00:00Z`);
  return Math.round((Date.parse(`${date}T00:00:00Z`) - today) / 86_400_000);
}

/** A warning when the release date is past or too close, or null. */
export function releaseDateWarning(
  date: string | null,
  now = new Date(),
): string | null {
  if (!date) return null;
  const d = daysUntil(date, now);
  if (d < 0)
    return `The release date has passed (${Math.abs(d)} day${d === -1 ? "" : "s"} ago). Pick a new date.`;
  if (d < LEAD_DAYS)
    return `The release date is ${d === 0 ? "today" : `${d} day${d === 1 ? "" : "s"} away`}. Symphonic needs about ${LEAD_DAYS} days to deliver to stores on time and for playlist pitching.`;
  return null;
}

const csvCell = (v: unknown) => {
  const s = Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v);
  // Cells starting with these could run as formulas in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export const toCsv = (rows: unknown[][]) =>
  rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

/** "01 - Title", safe as a file name. */
export function trackBaseName(t: Pick<Track, "position" | "title">): string {
  const title = (t.title || "Untitled").replace(/[\\/:*?"<>|]+/g, "_").trim();
  return `${String(t.position).padStart(2, "0")} - ${title}`;
}

/** File name for a track's audio inside the export. */
export function trackFileName(
  t: Track,
  file: Pick<DistroFile, "file_name">,
): string {
  const ext =
    file.file_name.match(/\.(wav|flac)$/i)?.[1].toLowerCase() ?? "wav";
  return `${trackBaseName(t)}.${ext}`;
}

/** One row per track with the release's details, for Symphonic's bulk entry. */
export function metadataCsv(
  r: Release,
  tracks: Track[],
  files: DistroFile[],
): string {
  const header = [
    "Release Title",
    "Release Version",
    "Release Artists",
    "Label",
    "Release Type",
    "Genre",
    "Language",
    "Release Date",
    "C Line",
    "P Line",
    "UPC",
    "Track Number",
    "Track Title",
    "Track Version",
    "Track Artists",
    "Songwriters",
    "Producers",
    "ISRC",
    "Explicit",
    "Audio File",
    "Audio Format",
    "Lyrics",
  ];
  const rows = tracks.map((t) => {
    const audio = files.find(
      (f) => f.kind === "audio" && f.track_id === t.id && f.status === "ready",
    );
    const m = (audio?.meta ?? {}) as Record<string, unknown>;
    return [
      r.title,
      r.version,
      r.artists,
      r.label,
      TYPE_LABEL[r.release_type],
      r.genre,
      r.language,
      r.release_date ?? "",
      r.c_line,
      r.p_line,
      r.upc,
      t.position,
      t.title,
      t.version,
      t.artists,
      t.writers,
      t.producers,
      t.isrc,
      t.explicit ? "Yes" : "No",
      audio ? trackFileName(t, audio) : "",
      m.sampleRate
        ? `${m.bitDepth}-bit ${m.sampleRate} Hz ${String(m.format).toUpperCase()}`
        : "",
      t.lyrics,
    ];
  });
  return toCsv([header, ...rows]);
}

export function splitsCsv(r: Release): string {
  return toCsv([
    ["Name", "Email", "Role", "Share %"],
    ...r.splits.map((s) => [s.name, s.email, s.role, s.share]),
  ]);
}
