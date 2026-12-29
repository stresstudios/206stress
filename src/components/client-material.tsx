import type { ReactNode } from "react";
import { addLink, removeLink } from "@/app/file-actions";
import type { Booking, BookingLink } from "@/lib/types";

interface Props {
  booking: Booking;
  links: BookingLink[];
  /** The client has uploaded at least one file that's still stored. */
  hasClientFiles: boolean;
  /** The service needs the client's material, e.g. mixing or mastering. */
  required: boolean;
  viewer: { id: string; staff: boolean };
  returnTo: string;
  /** The client's uploader, shown above the link form. */
  uploader?: ReactNode;
}

const dateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});
const small =
  "cursor-pointer rounded-md border border-edge px-2 py-0.5 text-xs text-ink/85 hover:border-leaf";
const field =
  "rounded-md border border-edge bg-field px-3 py-1.5 text-sm text-ink outline-none focus:border-leaf";

/**
 * What the client sends the studio: uploads, or links to files too big to
 * upload (Drive, Dropbox, WeTransfer). For services that need it, like
 * mixing and mastering, the client is asked until they've sent at least
 * one; staff see that they're still waiting.
 */
export function ClientMaterial({
  booking: b,
  links,
  hasClientFiles,
  required,
  viewer,
  returnTo,
  uploader,
}: Props) {
  const missing = required && !hasClientFiles && links.length === 0;
  const isClient = b.customer_id === viewer.id;

  return (
    <div className="space-y-3 text-sm">
      {missing &&
        (isClient ? (
          <div
            role="alert"
            className="rounded-md border border-red-700/40 bg-red-50 p-3 text-red-800"
          >
            <p className="font-medium">Required: send us your files</p>
            <p>
              Upload your song files below, or paste a link to them if
              they&apos;re too big. We can&apos;t start until we have at least
              one.
            </p>
          </div>
        ) : (
          <p className="text-red-700">
            Waiting on the client&apos;s files: they haven&apos;t uploaded
            anything or sent a link yet.
          </p>
        ))}

      {links.length > 0 && (
        <ul className="divide-y divide-edge">
          {links.map((l) => (
            <li
              key={l.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <div className="min-w-0">
                <a
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="block truncate text-leaf underline"
                >
                  {l.label || l.url}
                </a>
                <p className="text-xs text-bark">
                  Link from the client · sent{" "}
                  {dateFmt.format(new Date(l.created_at))}
                  {l.label && ` · ${l.url}`}
                </p>
              </div>
              {(viewer.staff || l.added_by === viewer.id) && (
                <form action={removeLink}>
                  <input type="hidden" name="linkId" value={l.id} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <button type="submit" className={small}>
                    Remove
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}

      {isClient && (
        <div className="space-y-3 border-t border-edge pt-3">
          <p className="text-ink">
            {required
              ? "Send us your files (stems, bounces or references):"
              : "Send us stems or reference tracks for this booking:"}
          </p>
          {uploader}
          <form action={addLink} className="space-y-2">
            <p className="text-bark">
              Too big to upload, or already shared? Paste a link instead (Google
              Drive, Dropbox, WeTransfer…). Make sure anyone with the link can
              open it.
            </p>
            <input type="hidden" name="bookingId" value={b.id} />
            <input type="hidden" name="returnTo" value={returnTo} />
            <div className="flex flex-wrap gap-2">
              <input
                type="url"
                name="url"
                required
                placeholder="https://…"
                aria-label="Link to your files"
                className={`${field} min-w-0 flex-1`}
              />
              <input
                name="label"
                maxLength={200}
                placeholder="What is it? (optional)"
                aria-label="What the link is"
                className={`${field} w-48`}
              />
              <button
                type="submit"
                className="cursor-pointer rounded-md bg-forest px-3 py-1.5 font-medium text-white hover:bg-forest-deep"
              >
                Send link
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
