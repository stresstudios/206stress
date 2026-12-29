import type { Metadata } from "next";
import { NoPromoBadge } from "@/components/no-promo-badge";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser, isStaff } from "@/lib/auth";
import { serviceLabel } from "@/lib/booking-detail";
import { loadBookingDetails } from "@/lib/bookings";
import { publicEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import type { Booking } from "@/lib/types";
import { PageLoader } from "@/components/spinning-logo";

export const metadata: Metadata = {
  title: "Deliver files",
  robots: { index: false },
};

/**
 * Every booking files can be sent to, newest first, searchable by the
 * customer's name, email or phone, so staff can find the right customer
 * however long ago the session was.
 */
async function Deliver({ searchParams }: PageProps<"/admin/deliver">) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/admin/deliver");
  if (!isStaff(user)) redirect("/dashboard");
  const q = String((await searchParams).q ?? "")
    .trim()
    .toLowerCase();

  const admin = createAdminClient();
  const { data } = await admin
    .from("bookings")
    .select("*")
    .in("status", ["confirmed", "completed"])
    .order("starts_at", { ascending: false, nullsFirst: true })
    .limit(500);
  const all = await loadBookingDetails(admin, (data ?? []) as Booking[]);
  const rows = q
    ? all.filter((d) =>
        [d.customerName, d.customerEmail, d.customerPhone, d.serviceName]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q)),
      )
    : all;
  const ids = rows.map((d) => d.booking.id);
  const { data: fileRows } = ids.length
    ? await admin
        .from("booking_files")
        .select("booking_id, kind")
        .in("booking_id", ids)
        .eq("status", "ready")
    : { data: [] };
  const counts = new Map<
    string,
    { preview: number; final: number; client: number }
  >();
  for (const f of fileRows ?? []) {
    const c = counts.get(f.booking_id) ?? { preview: 0, final: 0, client: 0 };
    c[f.kind as "preview" | "final" | "client"]++;
    counts.set(f.booking_id, c);
  }
  const dateFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: publicEnv.studioTimezone,
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  return (
    <div className="space-y-4">
      <p className="text-sm text-bark">
        Find the customer, then open their booking to upload mixes, full songs
        (.wav), tagged previews (.mp3), edited photos and edited videos. Files
        only go to that booking&apos;s customer.
      </p>
      <form className="flex gap-2" role="search">
        <input
          name="q"
          defaultValue={q}
          placeholder="Customer name, email or phone"
          aria-label="Search customers"
          className="w-full max-w-sm rounded-md border border-edge bg-field px-3 py-2 text-sm text-ink outline-none focus:border-leaf"
        />
        <button
          type="submit"
          className="cursor-pointer rounded-md bg-forest px-4 py-2 text-sm font-medium text-white hover:bg-forest-deep"
        >
          Search
        </button>
      </form>
      {rows.length === 0 ? (
        <p className="text-sm text-bark">No bookings match.</p>
      ) : (
        <ul className="divide-y divide-edge rounded-lg border border-edge">
          {rows.map((d) => {
            const c = counts.get(d.booking.id);
            return (
              <li key={d.booking.id}>
                <Link
                  href={`/admin/bookings/${d.booking.id}/files`}
                  className="flex flex-wrap items-baseline justify-between gap-2 p-4 text-sm hover:bg-moss"
                >
                  <span>
                    <span className="block text-ink">
                      {d.customerName}
                      <NoPromoBadge show={d.customerNoPromo} />
                    </span>
                    <span className="text-bark">
                      {serviceLabel(d)}
                      {d.booking.starts_at
                        ? ` · ${dateFmt.format(new Date(d.booking.starts_at))}`
                        : " · request"}
                    </span>
                  </span>
                  <span className="text-bark">
                    {c
                      ? [
                          c.preview &&
                            `${c.preview} preview${c.preview > 1 ? "s" : ""}`,
                          c.final &&
                            `${c.final} final${c.final > 1 ? "s" : ""}`,
                          c.client && `${c.client} from client`,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : "No files yet"}{" "}
                    <span className="text-leaf">Open →</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function DeliverPage(props: PageProps<"/admin/deliver">) {
  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin" className="text-sm text-leaf underline">
          ← Back to admin
        </Link>
        <h1 className="mt-2 text-2xl font-semibold text-ink">Deliver files</h1>
      </div>
      <Suspense fallback={<PageLoader />}>
        <Deliver {...props} />
      </Suspense>
    </div>
  );
}
