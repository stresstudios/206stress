import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth";
import { loadBookingDetails } from "@/lib/bookings";
import { serviceLabel } from "@/lib/lark/notify";
import { publicEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { formatMoney, formatWhen } from "@/lib/time";
import type { Booking, Profile, Service } from "@/lib/types";
import { setServiceMaxHours, setUserRole } from "./actions";

async function Admin() {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/admin");
  if (user.role !== "admin") redirect("/dashboard");

  const admin = createAdminClient();
  const [profilesRes, connsRes, bookingsRes, requestsRes, servicesRes] = await Promise.all([
    admin.from("profiles").select("*").order("role", { ascending: false }).order("email").limit(200),
    admin.from("staff_calendar_connections").select("staff_id, is_active"),
    admin
      .from("bookings")
      .select("*")
      .in("status", ["confirmed", "pending_payment"])
      .gte("ends_at", new Date().toISOString())
      .order("starts_at")
      .limit(100),
    // Paid requests (mixing, mastering, videos, reels) have no slot, so they
    // never appear in the calendar list above.
    admin
      .from("bookings")
      .select("*")
      .eq("status", "confirmed")
      .is("starts_at", null)
      .order("confirmed_at", { ascending: false })
      .limit(100),
    admin.from("services").select("*").eq("pricing", "hourly").order("sort_order"),
  ]);
  const hourlyServices = (servicesRes.data ?? []) as Service[];
  const profiles = (profilesRes.data ?? []) as Profile[];
  const linked = new Map((connsRes.data ?? []).map((c) => [c.staff_id as string, c.is_active as boolean]));
  const bookings = await loadBookingDetails(admin, (bookingsRes.data ?? []) as Booking[]);
  const requests = await loadBookingDetails(admin, (requestsRes.data ?? []) as Booking[]);

  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <h2 className="font-medium text-ink">Upcoming bookings</h2>
        {bookings.length === 0 ? (
          <p className="text-sm text-bark">Nothing upcoming.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-edge">
            <table className="w-full text-left text-sm">
              <thead className="text-bark">
                <tr>
                  {["When", "Session", "Client", "Team", "Paid", "Status"].map((h) => (
                    <th key={h} className="px-4 py-2 font-normal">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-edge text-ink/85">
                {bookings.map((b) => (
                  <tr key={b.booking.id}>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {formatWhen(b.booking, publicEnv.studioTimezone)}
                    </td>
                    <td className="px-4 py-2">{serviceLabel(b)}</td>
                    <td className="px-4 py-2">{b.customerName}</td>
                    <td className="px-4 py-2">{b.staffNames.join(", ")}</td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {formatMoney(b.booking.amount_paid_cents, b.booking.currency)} /{" "}
                      {formatMoney(b.booking.total_cents, b.booking.currency)}
                    </td>
                    <td className="px-4 py-2">
                      {b.booking.status === "confirmed" ? "Confirmed" : "Awaiting payment"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-medium text-ink">Open requests</h2>
        {requests.length === 0 ? (
          <p className="text-sm text-bark">No paid requests waiting.</p>
        ) : (
          <ul className="divide-y divide-edge rounded-lg border border-edge">
            {requests.map((r) => (
              <li key={r.booking.id} className="space-y-1 p-4 text-sm">
                <p className="text-ink">
                  {serviceLabel(r)} for {r.customerName}
                  {r.customerEmail && <span className="text-bark"> ({r.customerEmail})</span>}
                </p>
                <p className="text-bark">
                  {r.booking.quote_required
                    ? `${formatMoney(r.booking.amount_paid_cents, r.booking.currency)} deposit paid, quote needed`
                    : `Paid ${formatMoney(r.booking.amount_paid_cents, r.booking.currency)} of ${formatMoney(r.booking.total_cents, r.booking.currency)}`}
                </p>
                {r.booking.notes && <p className="whitespace-pre-wrap text-ink/85">{r.booking.notes}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-medium text-ink">Session length limits</h2>
        <p className="text-sm text-bark">
          Longest session customers can book online. Leave blank for no limit.
        </p>
        <ul className="divide-y divide-edge rounded-lg border border-edge">
          {hourlyServices.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
              <div>
                <p className="text-ink">{s.name}</p>
                <p className="text-bark">
                  {s.min_hours} hr minimum · {s.max_hours ? `${s.max_hours} hr maximum` : "no maximum"}
                </p>
              </div>
              <form action={setServiceMaxHours} className="flex items-center gap-2">
                <input type="hidden" name="serviceId" value={s.id} />
                <label className="flex items-center gap-2 text-bark">
                  <span>Max hours</span>
                  <input
                    type="number"
                    name="maxHours"
                    min={s.min_hours}
                    max={168}
                    step={1}
                    defaultValue={s.max_hours ?? ""}
                    placeholder="No limit"
                    className="w-24 rounded-md border border-edge bg-field px-2 py-1 text-ink"
                  />
                </label>
                <button
                  type="submit"
                  className="cursor-pointer rounded-md border border-edge px-3 py-1 text-ink/85 hover:border-leaf"
                >
                  Save
                </button>
              </form>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="font-medium text-ink">People and roles</h2>
        <ul className="divide-y divide-edge rounded-lg border border-edge">
          {profiles.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
              <div>
                <p className="text-ink">{p.full_name || p.email}</p>
                <p className="text-bark">
                  {p.email}
                  {p.role !== "customer" &&
                    ` · calendar ${linked.get(p.id) ? "linked" : "not linked"}`}
                </p>
              </div>
              <form action={setUserRole} className="flex items-center gap-2">
                <input type="hidden" name="userId" value={p.id} />
                <select
                  name="role"
                  defaultValue={p.role}
                  aria-label={`Role for ${p.full_name || p.email}`}
                  disabled={p.id === user.id}
                  className="rounded-md border border-edge bg-field px-2 py-1 text-ink"
                >
                  <option value="customer">Customer</option>
                  <option value="employee">Employee</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  type="submit"
                  disabled={p.id === user.id}
                  className="cursor-pointer rounded-md border border-edge px-3 py-1 text-ink/85 hover:border-leaf disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Save
                </button>
              </form>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function AdminPage() {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold text-ink">Admin</h1>
      <Suspense fallback={<p className="text-bark">Loading…</p>}>
        <Admin />
      </Suspense>
    </div>
  );
}
