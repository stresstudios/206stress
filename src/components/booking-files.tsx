import Link from "next/link";
import { deleteFile, setFilesReleased } from "@/app/file-actions";
import {
  canDownload,
  expiresAt,
  finalsUnlocked,
  formatBytes,
  KIND_LABEL,
  lockReason,
  type Viewer,
} from "@/lib/delivery-rules";
import { formatMoney } from "@/lib/time";
import { balanceDueCents, type Booking, type BookingFile } from "@/lib/types";

interface Props {
  booking: Booking;
  files: BookingFile[];
  viewer: Viewer & { admin: boolean };
  /** The page these forms return to. */
  returnTo: string;
}

const dateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});
const small =
  "cursor-pointer rounded-md border border-edge px-2 py-0.5 text-xs text-ink/85 hover:border-leaf";

/**
 * A booking's delivery files. Clients see previews and their own uploads,
 * and finals behind a padlock until the booking is paid off. Staff see
 * everything, with delete and (for cash bookings) release buttons.
 */
export function BookingFiles({ booking: b, files, viewer, returnTo }: Props) {
  const now = new Date();
  const unlocked = finalsUnlocked(b);
  const reason = lockReason(b);
  const finals = files.filter((f) => f.kind === "final");
  const due = balanceDueCents(b);

  const row = (f: BookingFile) => {
    const allowed = canDownload(viewer, b, f, now);
    const locked = f.kind === "final" && !unlocked && f.status === "ready";
    const gone = f.status === "removed" || expiresAt(f) <= now;
    const mayDelete =
      !gone &&
      (viewer.staff || (f.kind === "client" && f.uploaded_by === viewer.id));
    return (
      <li
        key={f.id}
        className="flex flex-wrap items-center justify-between gap-2 py-2"
      >
        <div className="min-w-0">
          <p className="truncate text-ink">
            {locked && !viewer.staff && <span aria-hidden>🔒 </span>}
            {f.file_name}
          </p>
          <p className="text-xs text-bark">
            {KIND_LABEL[f.kind]} · {formatBytes(f.size_bytes)}
            {gone
              ? ` · removed ${f.removed_at ? dateFmt.format(new Date(f.removed_at)) : "after 90 days"}`
              : ` · available until ${dateFmt.format(expiresAt(f))}`}
            {f.downloaded_at &&
              ` · downloaded ${dateFmt.format(new Date(f.downloaded_at))}`}
            {viewer.staff && locked && " · locked for the client"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {allowed && (
            <a href={`/api/files/${f.id}/download`} className={small}>
              Download
            </a>
          )}
          {mayDelete && (
            <form action={deleteFile}>
              <input type="hidden" name="fileId" value={f.id} />
              <input type="hidden" name="returnTo" value={returnTo} />
              <button type="submit" className={small}>
                Delete
              </button>
            </form>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-2 text-sm">
      {finals.length > 0 && !unlocked && !viewer.staff && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-edge bg-field p-3">
          <p className="text-ink">
            <span aria-hidden>🔒 </span>
            {reason === "pay" &&
              `Your final files unlock when the balance is paid.`}
            {reason === "quote" &&
              "Your final files unlock once your quote is set and paid."}
            {reason === "release" &&
              "Your final files will be released once you've paid at the studio."}
            {reason === "inactive" &&
              "These files aren't available for this booking."}
          </p>
          {reason === "pay" && due > 0 && (
            <Link
              href={`/pay/${b.id}`}
              className="rounded-md bg-forest px-3 py-1.5 font-medium text-white hover:bg-forest-deep"
            >
              Pay {formatMoney(due, b.currency)} to unlock
            </Link>
          )}
        </div>
      )}
      {viewer.staff && finals.length > 0 && (
        <p className="text-bark">
          Finals are{" "}
          {unlocked ? "unlocked for the client" : "locked for the client"}
          {b.pay_in_person
            ? unlocked
              ? b.paid_in_person_at
                ? " (paid at the studio)."
                : " (released early by an admin)."
              : ": this is a cash booking, so they unlock when it's marked paid on /admin."
            : unlocked
              ? " (paid in full)."
              : ` until ${b.quote_required ? "the quote is set and paid" : `the ${formatMoney(due, b.currency)} balance is paid`}.`}
        </p>
      )}
      {viewer.admin && b.pay_in_person && !b.paid_in_person_at && (
        <form action={setFilesReleased}>
          <input type="hidden" name="bookingId" value={b.id} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <input
            type="hidden"
            name="release"
            value={b.files_released_at ? "0" : "1"}
          />
          <button type="submit" className={small}>
            {b.files_released_at
              ? "Lock files again"
              : "Release files before payment"}
          </button>
        </form>
      )}
      {files.length === 0 ? (
        <p className="text-bark">No files yet.</p>
      ) : (
        <ul className="divide-y divide-edge">{files.map(row)}</ul>
      )}
    </div>
  );
}
