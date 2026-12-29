import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PaymentsUnavailable } from "@/components/payments-unavailable";
import { BalancePayment } from "@/components/balance-payment";
import { getSessionUser } from "@/lib/auth";
import { loadBookingDetail } from "@/lib/bookings";
import { publicEnv, squareConfig } from "@/lib/env";
import { serviceLabel } from "@/lib/booking-detail";
import { createAdminClient } from "@/lib/supabase/server";
import { paymentSummary } from "@/lib/payment-summary";
import { formatMoney, formatWhen } from "@/lib/time";
import { balanceDueCents, canPayBalance } from "@/lib/types";
import { PageLoader } from "@/components/spinning-logo";

export const metadata: Metadata = {
  title: "Pay your balance",
  robots: { index: false },
};

async function Balance({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=/pay/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const detail = await loadBookingDetail(createAdminClient(), id);
  // Same page for "missing" and "not yours", so ids cannot be probed.
  if (!detail || detail.booking.customer_id !== user.id) notFound();
  const { booking } = detail;
  const due = balanceDueCents(booking);
  const square = squareConfig();

  return (
    <div className="max-w-md space-y-5">
      <div className="rounded-lg border border-edge p-5 text-sm">
        <p className="font-semibold text-ink">{serviceLabel(detail)}</p>
        <p className="mt-1 text-ink/85">{formatWhen(booking, publicEnv.studioTimezone)}</p>
        <p className="mt-3 text-bark">{paymentSummary(booking)}</p>
        {canPayBalance(booking) && (
          <p className="mt-1 text-bark">
            Balance due:{" "}
            <span className="font-semibold text-ink">{formatMoney(due, booking.currency)}</span>
          </p>
        )}
      </div>

      {canPayBalance(booking) && !square ? (
        <PaymentsUnavailable what="payment" />
      ) : canPayBalance(booking) && square ? (
        <BalancePayment
          bookingId={booking.id}
          amountCents={due}
          paidCents={booking.amount_paid_cents}
          currency={booking.currency}
          square={square}
        />
      ) : (
        <p className="text-sm text-bark">
          {booking.quote_required
            ? "We haven't sent your final price yet. You'll be able to pay the balance here once we have."
            : booking.status === "confirmed" || booking.status === "completed"
              ? "Nothing left to pay. Thank you!"
              : "This booking can't be paid online."}{" "}
          <Link href="/dashboard" className="underline hover:text-leaf">
            Back to my bookings
          </Link>
        </p>
      )}
    </div>
  );
}

export default function PayPage({ params }: PageProps<"/pay/[id]">) {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold text-ink">Pay your balance</h1>
      <Suspense fallback={<PageLoader />}>
        <Balance params={params} />
      </Suspense>
    </div>
  );
}
