import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser, isStaff, type SessionUser } from "@/lib/auth";
import { loadBookingDetails } from "@/lib/bookings";
import { serviceLabel } from "@/lib/lark/notify";
import { publicEnv } from "@/lib/env";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { formatMoney, formatWhen } from "@/lib/time";
import { balanceDueCents, canPayBalance, type Booking, type Service } from "@/lib/types";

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
    <section className="space-y-3 rounded-lg border border-edge p-5">
      <h2 className="font-medium text-ink">Google Calendar</h2>
      {conn?.is_active ? (
        <>
          <p className="text-sm text-ink/85">
            Linked to <span className="text-ink">{conn.google_email}</span>. Clients cannot be
            booked over anything on this calendar; they never see what your events are.
          </p>
          <form action="/api/google/disconnect" method="post">
            <button type="submit" className="cursor-pointer text-sm text-bark underline hover:text-leaf">
              Disconnect
            </button>
          </form>
        </>
      ) : (
        <>
          <p className="text-sm text-ink/85">
            {conn
              ? "Your calendar link has stopped working and needs to be renewed."
              : "Not linked yet."}{" "}
            Sessions that need you cannot be booked until your calendar is linked.
          </p>
          <a
            href="/api/google/oauth/start"
            className="inline-block rounded-md bg-forest px-4 py-2 text-sm font-medium text-white hover:bg-forest-deep"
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
      <h2 className="font-medium text-ink">Your upcoming sessions</h2>
      {sessions.length === 0 ? (
        <p className="text-sm text-bark">Nothing booked.</p>
      ) : (
        <ul className="divide-y divide-edge rounded-lg border border-edge">
          {sessions.map((s) => (
            <li key={s.booking.id} className="p-4 text-sm">
              <p className="text-ink">
                {formatWhen(s.booking, publicEnv.studioTimezone)}
              </p>
              <p className="text-bark">
                {serviceLabel(s)} with {s.customerName}
                {balanceDueCents(s.booking) > 0 &&
                  ` · balance due ${formatMoney(balanceDueCents(s.booking), s.booking.currency)}`}
              </p>
              {s.booking.notes && <p className="mt-1 text-bark">{s.booking.notes}</p>}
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
    supabase.from("bookings").select("*").order("created_at", { ascending: false }).limit(50),
    supabase.from("services").select("id, name"),
  ]);
  const names = new Map(((services ?? []) as Pick<Service, "id" | "name">[]).map((s) => [s.id, s.name]));
  const rows = ((bookings ?? []) as Booking[]).filter((b) => b.status !== "expired");

  return (
    <section className="space-y-3">
      <h2 className="font-medium text-ink">Your bookings</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-bark">No bookings yet.</p>
      ) : (
        <ul className="divide-y divide-edge rounded-lg border border-edge">
          {rows.map((b) => (
            <li key={b.id} className="flex flex-wrap items-baseline justify-between gap-2 p-4 text-sm">
              <div>
                <p className="text-ink">{formatWhen(b, publicEnv.studioTimezone)}</p>
                <p className="text-bark">
                  {names.get(b.service_id) ?? "Session"}
                  {b.hours ? ` (${b.hours} hr)` : ""} ·{" "}
                  {b.quote_required
                    ? `${formatMoney(b.amount_paid_cents, b.currency)} deposit paid, final price by quote`
                    : `paid ${formatMoney(b.amount_paid_cents, b.currency)} of ${formatMoney(b.total_cents, b.currency)}`}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-ink/85">{STATUS_LABEL[b.status]}</span>
                {canPayBalance(b) && (
                  <Link
                    href={`/pay/${b.id}`}
                    className="rounded-md bg-forest px-3 py-1.5 font-medium text-white hover:bg-forest-deep"
                  >
                    Pay {formatMoney(balanceDueCents(b), b.currency)} balance
                  </Link>
                )}
              </div>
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
        <p role="status" className="rounded-md border border-edge px-4 py-3 text-sm text-ink/85">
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
      <p className="text-sm text-bark">
        <Link href="/account/passkey" className="underline hover:text-leaf">
          Manage your passkeys
        </Link>
      </p>
    </div>
  );
}

export default function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold text-ink">Dashboard</h1>
      <Suspense fallback={<p className="text-bark">Loading…</p>}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
