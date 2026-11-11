import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser, isStaff, type SessionUser } from "@/lib/auth";
import { loadBookingDetails } from "@/lib/bookings";
import { publicEnv } from "@/lib/env";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { formatMoney, formatRange } from "@/lib/time";
import type { Booking, Service } from "@/lib/types";

const CALENDAR_MESSAGES: Record<string, string> = {
  linked: "Google Calendar linked.",
  unlinked: "Google Calendar disconnected.",
  denied: "Google sign-in was cancelled.",
  missing_permission: "Calendar access was not granted. Link again and leave the calendar boxes ticked.",
  invalid_state: "That link attempt expired. Please try again.",
  error: "Could not link Google Calendar. Please try again.",
};

async function CalendarPanel({ user }: { user: SessionUser }) {
  // Tokens live in a table with no client access; read only safe columns.
  const { data: conn } = await createAdminClient()
    .from("staff_calendar_connections")
    .select("google_email, is_active, last_error")
    .eq("staff_id", user.id)
    .maybeSingle();

  return (
    <section className="space-y-3 rounded-lg border border-neutral-800 p-5">
      <h2 className="font-medium text-white">Google Calendar</h2>
      {conn?.is_active ? (
        <>
          <p className="text-sm text-neutral-300">
            Linked to <span className="text-white">{conn.google_email}</span>. Clients cannot be
            booked over anything on this calendar; they never see what your events are.
          </p>
          <form action="/api/google/disconnect" method="post">
            <button type="submit" className="cursor-pointer text-sm text-neutral-400 underline hover:text-white">
              Disconnect
            </button>
          </form>
        </>
      ) : (
        <>
          <p className="text-sm text-neutral-300">
            {conn
              ? "Your calendar link has stopped working and needs to be renewed."
              : "Not linked yet."}{" "}
            Sessions that need you cannot be booked until your calendar is linked.
          </p>
          <a
            href="/api/google/oauth/start"
            className="inline-block rounded-md bg-white px-4 py-2 text-sm font-medium text-black hover:bg-neutral-200"
          >
            Link Google Calendar
          </a>
        </>
      )}
    </section>
  );
}

async function StaffSessions({ user }: { user: SessionUser }) {
  const admin = createAdminClient();
  const { data: mine } = await admin
    .from("booking_staff")
    .select("booking_id")
    .eq("staff_id", user.id)
    .eq("active", true);
  const ids = (mine ?? []).map((r) => r.booking_id as string);
  const { data } = ids.length
    ? await admin
        .from("bookings")
        .select("*")
        .in("id", ids)
        .eq("status", "confirmed")
        .gte("ends_at", new Date().toISOString())
        .order("starts_at")
        .limit(50)
    : { data: [] };
  const sessions = await loadBookingDetails(admin, (data ?? []) as Booking[]);

  return (
    <section className="space-y-3">
      <h2 className="font-medium text-white">Your upcoming sessions</h2>
      {sessions.length === 0 ? (
        <p className="text-sm text-neutral-500">Nothing booked.</p>
      ) : (
        <ul className="divide-y divide-neutral-800 rounded-lg border border-neutral-800">
          {sessions.map((s) => (
            <li key={s.booking.id} className="p-4 text-sm">
              <p className="text-white">
                {formatRange(s.booking.starts_at, s.booking.ends_at, publicEnv.studioTimezone)}
              </p>
              <p className="text-neutral-400">
                {s.serviceName} with {s.customerName}
                {s.booking.total_cents > s.booking.amount_paid_cents &&
                  ` · balance due ${formatMoney(s.booking.total_cents - s.booking.amount_paid_cents, s.booking.currency)}`}
              </p>
              {s.booking.notes && <p className="mt-1 text-neutral-500">{s.booking.notes}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const STATUS_LABEL: Record<string, string> = {
  pending_payment: "Awaiting payment",
  confirmed: "Confirmed",
  completed: "Completed",
  cancelled: "Cancelled",
  expired: "Not completed",
};

async function CustomerBookings() {
  // User-scoped client: row level security limits this to their own rows.
  const supabase = await createClient();
  const [{ data: bookings }, { data: services }] = await Promise.all([
    supabase.from("bookings").select("*").order("starts_at", { ascending: false }).limit(50),
    supabase.from("services").select("id, name"),
  ]);
  const names = new Map(((services ?? []) as Pick<Service, "id" | "name">[]).map((s) => [s.id, s.name]));
  const rows = ((bookings ?? []) as Booking[]).filter((b) => b.status !== "expired");

  return (
    <section className="space-y-3">
      <h2 className="font-medium text-white">Your bookings</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500">No bookings yet.</p>
      ) : (
        <ul className="divide-y divide-neutral-800 rounded-lg border border-neutral-800">
          {rows.map((b) => (
            <li key={b.id} className="flex flex-wrap items-baseline justify-between gap-2 p-4 text-sm">
              <div>
                <p className="text-white">{formatRange(b.starts_at, b.ends_at, publicEnv.studioTimezone)}</p>
                <p className="text-neutral-400">
                  {names.get(b.service_id) ?? "Session"} · paid {formatMoney(b.amount_paid_cents, b.currency)} of{" "}
                  {formatMoney(b.total_cents, b.currency)}
                </p>
              </div>
              <span className="text-neutral-300">{STATUS_LABEL[b.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

async function Dashboard({ searchParams }: { searchParams: Promise<{ calendar?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/dashboard");
  const notice = CALENDAR_MESSAGES[(await searchParams).calendar ?? ""];

  return (
    <div className="space-y-8">
      {notice && (
        <p role="status" className="rounded-md border border-neutral-700 px-4 py-3 text-sm text-neutral-200">
          {notice}
        </p>
      )}
      {isStaff(user) && (
        <>
          <CalendarPanel user={user} />
          <StaffSessions user={user} />
        </>
      )}
      <CustomerBookings />
    </div>
  );
}

export default function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold text-white">Dashboard</h1>
      <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
