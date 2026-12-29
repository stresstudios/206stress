import type { Metadata } from "next";
import { Suspense } from "react";
import { BookingFlow } from "@/components/booking-flow";
import { PaymentsUnavailable } from "@/components/payments-unavailable";
import { getSessionUser } from "@/lib/auth";
import { MAX_ADVANCE_DAYS } from "@/lib/availability";
import { publicEnv, squareConfig } from "@/lib/env";
import { createPublicClient } from "@/lib/supabase/server";
import { addDays, dateInTz } from "@/lib/time";
import type { Service, ServiceAddon } from "@/lib/types";
import { PageLoader } from "@/components/spinning-logo";

export const metadata: Metadata = {
  title: "Book a session",
};

async function Booking() {
  const square = squareConfig();
  if (!square) return <PaymentsUnavailable what="booking" />;
  const supabase = createPublicClient();
  const [user, { data }, { data: addons }] = await Promise.all([
    getSessionUser(),
    supabase.from("services").select("*").eq("is_active", true).order("sort_order"),
    supabase.from("service_addons").select("*").eq("is_active", true).order("sort_order"),
  ]);
  const today = dateInTz(new Date(), publicEnv.studioTimezone);

  return (
    <BookingFlow
      services={(data ?? []) as Service[]}
      addons={(addons ?? []) as ServiceAddon[]}
      signedIn={!!user}
      timeZone={publicEnv.studioTimezone}
      minDate={today}
      maxDate={addDays(today, MAX_ADVANCE_DAYS)}
      square={square}
    />
  );
}

export default function BookPage() {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold text-ink">Book a session</h1>
      <Suspense fallback={<PageLoader />}>
        <Booking />
      </Suspense>
    </div>
  );
}
