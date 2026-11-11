import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth";
import { loadBookingDetails } from "@/lib/bookings";
import { publicEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { formatMoney, formatRange } from "@/lib/time";
import type { Booking, Profile } from "@/lib/types";
import { setUserRole } from "./actions";

async function Admin() {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/admin");
  if (user.role !== "admin") redirect("/dashboard");

  const admin = createAdminClient();
  const [profilesRes, connsRes, bookingsRes] = await Promise.all([
    admin.from("profiles").select("*").order("role", { ascending: false }).order("email").limit(200),
    admin.from("staff_calendar_connections").select("staff_id, is_active"),
    admin
      .from("bookings")
      .select("*")
      .in("status", ["confirmed", "pending_payment"])
      .gte("ends_at", new Date().toISOString())
      .order("starts_at")
      .limit(100),
  ]);
  const profiles = (profilesRes.data ?? []) as Profile[];
  const linked = new Map((connsRes.data ?? []).map((c) => [c.staff_id as string, c.is_active as boolean]));
  const bookings = await loadBookingDetails(admin, (bookingsRes.data ?? []) as Booking[]);

  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <h2 className="font-medium text-white">Upcoming bookings</h2>
        {bookings.length === 0 ? (
          <p className="text-sm text-neutral-500">Nothing upcoming.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-neutral-800">
            <table className="w-full text-left text-sm">
              <thead className="text-neutral-400">
                <tr>
                  {["When", "Session", "Client", "Team", "Paid", "Status"].map((h) => (
                    <th key={h} className="px-4 py-2 font-normal">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800 text-neutral-200">
                {bookings.map((b) => (
                  <tr key={b.booking.id}>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {formatRange(b.booking.starts_at, b.booking.ends_at, publicEnv.studioTimezone)}
                    </td>
                    <td className="px-4 py-2">{b.serviceName}</td>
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
        <h2 className="font-medium text-white">People and roles</h2>
        <ul className="divide-y divide-neutral-800 rounded-lg border border-neutral-800">
          {profiles.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
              <div>
                <p className="text-white">{p.full_name || p.email}</p>
                <p className="text-neutral-500">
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
                  className="rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1 text-white"
                >
                  <option value="customer">Customer</option>
                  <option value="employee">Employee</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  type="submit"
                  disabled={p.id === user.id}
                  className="cursor-pointer rounded-md border border-neutral-700 px-3 py-1 text-neutral-200 hover:border-neutral-400 disabled:cursor-not-allowed disabled:opacity-40"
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
      <h1 className="text-2xl font-semibold text-white">Admin</h1>
      <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
        <Admin />
      </Suspense>
    </div>
  );
}
