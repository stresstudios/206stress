import type { Metadata } from "next";
import { Suspense } from "react";
import { BookingFlow } from "@/components/booking-flow";
import { PaymentsUnavailable } from "@/components/payments-unavailable";
import { getSessionUser, isStaff } from "@/lib/auth";
import { MAX_ADVANCE_DAYS } from "@/lib/availability";
import { publicEnv, squareConfig } from "@/lib/env";
import { createAdminClient, createPublicClient } from "@/lib/supabase/server";
import { addDays, dateInTz } from "@/lib/time";
import type { Service, ServiceAddon } from "@/lib/types";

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
  // The team also sees team-only services, such as the $1 test session.
  const teamServices = isStaff(user)
    ? ((
        await createAdminClient()
          .from("services")
          .select("*")
          .eq("is_active", true)
          .eq("team_only", true)
          .order("sort_order")
      ).data ?? [])
    : [];
  const today = dateInTz(new Date(), publicEnv.studioTimezone);

  return (
    <BookingFlow
      services={[...(data ?? []), ...teamServices] as Service[]}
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
      <Suspense fallback={<p className="text-bark">Loading…</p>}>
        <Booking />
      </Suspense>
    </div>
  );
}
