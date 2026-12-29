import Link from "next/link";
import type { BookingDetail } from "@/lib/booking-detail";
import { formatMoney } from "@/lib/time";
import { MANUAL_METHOD_LABEL } from "@/lib/types";
import {
  claimRequest,
  deleteBooking,
  markPaidInPerson,
  offerSession,
  releaseRequest,
  setBookingBalance,
  setBookingStatus,
  takeSession,
  undoPaidInPerson,
} from "./actions";

const small =
  "cursor-pointer rounded-md border border-edge px-3 py-1 text-xs text-ink/85 hover:border-leaf";
const danger =
  "cursor-pointer rounded-md bg-red-700 px-3 py-1 text-xs font-medium text-white hover:bg-red-800";
const summary =
  "cursor-pointer list-none rounded-md border border-edge px-3 py-1 text-xs text-ink/85 hover:border-leaf [&::-webkit-details-marker]:hidden";

interface Props {
  detail: BookingDetail;
  /** The signed-in team member. */
  viewerId: string;
  isAdmin: boolean;
  /** Admins may delete bookings with no money taken. */
  canDelete: boolean;
}

/** One-button form posting a booking id to a server action. */
function ActionButton({
  action,
  bookingId,
  label,
  extra,
}: {
  action: (formData: FormData) => Promise<void>;
  bookingId: string;
  label: string;
  extra?: Record<string, string>;
}) {
  return (
    <form action={action}>
      <input type="hidden" name="bookingId" value={bookingId} />
      {Object.entries(extra ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" className={small}>
        {label}
      </button>
    </form>
  );
}

/**
 * Admins only: raise or lower what a client still owes. Shown only while a
 * balance is owed; money already paid is never changed.
 */
export function EditBalance({
  booking: b,
}: {
  booking: BookingDetail["booking"];
}) {
  const editable =
    (b.status === "confirmed" || b.status === "completed") &&
    !b.quote_required &&
    b.balance_cents > 0;
  if (!editable) return null;
  return (
    <details>
      <summary className={summary}>Edit balance…</summary>
      <form
        action={setBookingBalance}
        className="mt-2 w-64 space-y-2 rounded-md border border-edge bg-white p-3 text-xs"
      >
        <input type="hidden" name="bookingId" value={b.id} />
        <p className="text-bark">
          Paid so far: {formatMoney(b.amount_paid_cents, b.currency)} (not
          changed)
        </p>
        <label className="flex items-center gap-2 text-bark">
          <span>Still owed $</span>
          <input
            name="balance"
            inputMode="decimal"
            required
            pattern="\d+(\.\d{1,2})?"
            defaultValue={(b.balance_cents / 100).toFixed(2)}
            aria-label="Remaining balance"
            className="w-24 rounded-md border border-edge px-2 py-1 text-ink"
          />
        </label>
        <button type="submit" className={small}>
          Save balance
        </button>
      </form>
    </details>
  );
}

/**
 * Buttons for one booking on /admin: hand a session over or take one, claim
 * a request, change the price (admins), mark done, cancel and delete.
 */
export function BookingActions({
  detail,
  viewerId,
  isAdmin,
  canDelete,
}: Props) {
  const b = detail.booking;
  const cancellable =
    b.status === "confirmed" || b.status === "pending_payment";
  const isSession = b.starts_at !== null;
  const upcoming =
    isSession &&
    b.status === "confirmed" &&
    new Date(b.starts_at!) > new Date();
  const mine = detail.staffIds.includes(viewerId);
  const isRequest =
    !isSession && (b.status === "confirmed" || b.status === "completed");
  // Cash bookings are paid at the studio: staff mark them paid, which
  // unlocks the client's final files.
  const active = b.status === "confirmed" || b.status === "completed";
  const cashUnpaid = active && b.pay_in_person && !b.paid_in_person_at;
  const cashPaid = active && b.pay_in_person && Boolean(b.paid_in_person_at);
  return (
    <div className="flex flex-wrap items-start gap-2">
      {(b.status === "confirmed" || b.status === "completed") && (
        <Link href={`/admin/bookings/${b.id}/files`} className={small}>
          Files
        </Link>
      )}
      {upcoming && detail.offered && !mine && (
        <ActionButton action={takeSession} bookingId={b.id} label="Take it" />
      )}
      {upcoming && detail.offered && (mine || isAdmin) && (
        <ActionButton
          action={offerSession}
          bookingId={b.id}
          label="Withdraw offer"
          extra={{ withdraw: "1" }}
        />
      )}
      {upcoming && !detail.offered && (mine || isAdmin) && (
        <ActionButton
          action={offerSession}
          bookingId={b.id}
          label="Offer to team"
        />
      )}
      {isRequest && !b.claimed_by && (
        <ActionButton action={claimRequest} bookingId={b.id} label="Claim" />
      )}
      {isRequest && b.claimed_by && (b.claimed_by === viewerId || isAdmin) && (
        <ActionButton
          action={releaseRequest}
          bookingId={b.id}
          label="Release"
        />
      )}
      {isAdmin && <EditBalance booking={b} />}
      {cashUnpaid && (
        <details>
          <summary className={summary}>
            {b.status === "confirmed" ? "Mark paid / done…" : "Mark paid…"}
          </summary>
          <form
            action={markPaidInPerson}
            className="mt-2 w-72 space-y-2 rounded-md border border-edge bg-white p-3 text-xs"
          >
            <input type="hidden" name="bookingId" value={b.id} />
            <p className="text-bark">
              Paid at the studio
              {b.balance_cents > 0 &&
                ` (${formatMoney(b.balance_cents, b.currency)} will be recorded)`}
              . This unlocks the client&apos;s final files and tells the finance
              channel.
            </p>
            <select
              name="method"
              defaultValue="cash"
              aria-label="How they paid"
              className="w-full rounded-md border border-edge px-2 py-1 text-ink"
            >
              {Object.entries(MANUAL_METHOD_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-2">
              {b.status === "confirmed" && (
                <button
                  type="submit"
                  name="complete"
                  value="1"
                  className={small}
                >
                  Mark paid &amp; done
                </button>
              )}
              <button type="submit" name="complete" value="0" className={small}>
                Mark paid only
              </button>
            </div>
          </form>
        </details>
      )}
      {cashPaid && (
        <span className="rounded-md bg-moss px-3 py-1 text-xs text-leaf">
          ✓ Paid at the studio
        </span>
      )}
      {cashPaid && isAdmin && (
        <ActionButton
          action={undoPaidInPerson}
          bookingId={b.id}
          label="Undo paid"
        />
      )}
      {b.status === "confirmed" && !cashUnpaid && (
        <form action={setBookingStatus}>
          <input type="hidden" name="bookingId" value={b.id} />
          <input type="hidden" name="to" value="completed" />
          <button type="submit" className={small}>
            Mark done
          </button>
        </form>
      )}
      {b.status === "completed" && (
        <form action={setBookingStatus}>
          <input type="hidden" name="bookingId" value={b.id} />
          <input type="hidden" name="to" value="confirmed" />
          <button type="submit" className={small}>
            Undo done
          </button>
        </form>
      )}
      {cancellable && (
        <details className="group">
          <summary className={summary}>Cancel…</summary>
          <form
            action={setBookingStatus}
            className="mt-2 w-64 space-y-2 rounded-md border border-edge bg-white p-3 text-xs"
          >
            <input type="hidden" name="bookingId" value={b.id} />
            <input type="hidden" name="to" value="cancelled" />
            <label className="block space-y-1">
              <span className="text-bark">
                Reason (optional, shown to the client)
              </span>
              <input
                name="reason"
                maxLength={500}
                className="w-full rounded-md border border-edge px-2 py-1 text-ink"
              />
            </label>
            <label className="flex items-center gap-2 text-ink/85">
              <input type="checkbox" name="emailClient" defaultChecked />
              Email the client
            </label>
            {b.amount_paid_cents > 0 && (
              <p className="text-bark">
                This doesn&apos;t refund them. Refund in Square if owed.
              </p>
            )}
            <button type="submit" className={danger}>
              Cancel booking
            </button>
          </form>
        </details>
      )}
      {canDelete && (
        <details>
          <summary className={summary}>Delete…</summary>
          <form
            action={deleteBooking}
            className="mt-2 w-56 space-y-2 rounded-md border border-edge bg-white p-3 text-xs"
          >
            <input type="hidden" name="bookingId" value={b.id} />
            <p className="text-bark">
              Removes it for good, with its calendar events. No email is sent.
            </p>
            <button type="submit" className={danger}>
              Delete booking
            </button>
          </form>
        </details>
      )}
    </div>
  );
}
