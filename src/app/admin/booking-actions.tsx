import type { Booking } from "@/lib/types";
import { deleteBooking, setBookingStatus } from "./actions";

const small =
  "cursor-pointer rounded-md border border-edge px-3 py-1 text-xs text-ink/85 hover:border-leaf";
const danger =
  "cursor-pointer rounded-md bg-red-700 px-3 py-1 text-xs font-medium text-white hover:bg-red-800";
const summary =
  "cursor-pointer list-none rounded-md border border-edge px-3 py-1 text-xs text-ink/85 hover:border-leaf [&::-webkit-details-marker]:hidden";

interface Props {
  booking: Booking;
  /** Admins may delete unpaid (or team-only test) bookings. */
  canDelete: boolean;
}

/** Mark done, undo, cancel and delete buttons for one booking on /admin. */
export function BookingActions({ booking: b, canDelete }: Props) {
  const cancellable = b.status === "confirmed" || b.status === "pending_payment";
  return (
    <div className="flex flex-wrap items-start gap-2">
      {b.status === "confirmed" && (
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
              <span className="text-bark">Reason (optional, shown to the client)</span>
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
              <p className="text-bark">This doesn&apos;t refund them. Refund in Square if owed.</p>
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
            <p className="text-bark">Removes it for good, with its calendar events. No email is sent.</p>
            <button type="submit" className={danger}>
              Delete booking
            </button>
          </form>
        </details>
      )}
    </div>
  );
}
