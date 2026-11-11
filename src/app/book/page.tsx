import { Suspense } from "react";
import { BookingFlow } from "@/components/booking-flow";
import { getSessionUser } from "@/lib/auth";
import { MAX_ADVANCE_DAYS } from "@/lib/availability";
import { publicEnv } from "@/lib/env";
import { createPublicClient } from "@/lib/supabase/server";
import { addDays, dateInTz } from "@/lib/time";
import type { Service } from "@/lib/types";

async function Booking() {
  const [user, { data }] = await Promise.all([
    getSessionUser(),
    createPublicClient().from("services").select("*").eq("is_active", true).order("sort_order"),
  ]);
  const today = dateInTz(new Date(), publicEnv.studioTimezone);

  return (
    <BookingFlow
      services={(data ?? []) as Service[]}
      signedIn={!!user}
      timeZone={publicEnv.studioTimezone}
      minDate={today}
      maxDate={addDays(today, MAX_ADVANCE_DAYS)}
      square={{
        applicationId: publicEnv.squareApplicationId,
        locationId: publicEnv.squareLocationId,
        environment: publicEnv.squareEnvironment,
      }}
    />
  );
}

export default function BookPage() {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold text-white">Book a session</h1>
      <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
        <Booking />
      </Suspense>
    </div>
  );
}
