import type { Metadata } from "next";
import { NoPromoBadge } from "@/components/no-promo-badge";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser, isStaff, type SessionUser } from "@/lib/auth";
import { calendarReady } from "@/lib/availability/calendars";
import { loadBookingDetails } from "@/lib/bookings";
import { serviceLabel } from "@/lib/booking-detail";
import { paymentSummary } from "@/lib/payment-summary";
import { BookingFiles } from "@/components/booking-files";
import { FileUploader } from "@/components/file-uploader";
import { loadFiles, loadLinks } from "@/lib/deliveries";
import { ClientMaterial } from "@/components/client-material";
import { MAX_CLIENT_UPLOAD_BYTES } from "@/lib/delivery-rules";
import { FILE_NOTICES } from "@/lib/file-notices";
import { r2Configured } from "@/lib/r2";
import { publicEnv } from "@/lib/env";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { formatMoney, formatWhen } from "@/lib/time";
import {
  balanceDueCents,
  canPayBalance,
  type Booking,
  type BookingFile,
  type Service,
} from "@/lib/types";
import { PageLoader } from "@/components/spinning-logo";

export const metadata: Metadata = {
  title: "Dashboard",
  robots: { index: false },
};

/** Short calendar status; connecting and settings live on the account page. */
async function CalendarSummary({ user }: { user: SessionUser }) {
  const { data } = await createAdminClient()
    .from("calendar_connections")
    .select("user_id, google_email, check_conflicts, is_active")
    .eq("user_id", user.id);
  const conns = data ?? [];
  const staff = isStaff(user);
  const ready = calendarReady(user.id, conns);
  const broken = conns.some((c) => !c.is_active);

  let text: string;
  if (!conns.length) {
    text = staff
      ? "No Google Calendar connected. Sessions that need you can't be booked until you connect one."
      : "Connect Google Calendar to have your sessions added to it automatically.";
  } else if (staff && !ready) {
    text = broken
      ? "A calendar needs reconnecting. Until then, sessions that need you can't be booked."
      : "None of your calendars is set to block bookings, so sessions that need you can't be booked.";
  } else {
    text = `Connected: ${conns.map((c) => c.google_email).join(", ")}.${broken ? " One needs reconnecting." : ""}`;
  }
  const warn = staff ? !ready : broken;

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge p-4 text-sm">
      <div>
        <h2 className="font-medium text-ink">Google Calendar</h2>
        <p className={warn ? "text-red-700" : "text-bark"}>{text}</p>
      </div>
      <Link
        href="/account#calendars"
        className="rounded-md border border-leaf px-3 py-1.5 text-leaf hover:bg-moss"
      >
        {conns.length ? "Manage calendars" : "Connect calendar"}
      </Link>
    </section>
  );
}

/** How much offered or unclaimed work is waiting, with a link to pick it up. */
async function UpForGrabs() {
  const admin = createAdminClient();
  const [{ data: offered }, { count: requests }] = await Promise.all([
    admin
      .from("booking_staff")
      .select("booking_id, bookings!inner(status, starts_at)")
      .not("offered_at", "is", null)
      .eq("active", true)
      .eq("bookings.status", "confirmed")
      .gt("bookings.starts_at", new Date().toISOString()),
    admin
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("status", "confirmed")
      .is("starts_at", null)
      .is("claimed_by", null),
  ]);
  const sessions = offered?.length ?? 0;
  const open = requests ?? 0;
  if (!sessions && !open) return null;
  const parts = [
    sessions && `${sessions} session${sessions === 1 ? "" : "s"} offered up`,
    open && `${open} paid request${open === 1 ? "" : "s"} to claim`,
  ].filter(Boolean);

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-leaf p-4 text-sm">
      <div>
        <h2 className="font-medium text-ink">Up for grabs</h2>
        <p className="text-bark">
          {parts.join(" and ")}. First to take one gets it.
        </p>
      </div>
      <Link
        href="/admin#work"
        className="rounded-md bg-forest px-3 py-1.5 font-medium text-white hover:bg-forest-deep"
      >
        See what&apos;s open
      </Link>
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
  const { data: claimed } = await admin
    .from("bookings")
    .select("*")
    .eq("claimed_by", user.id)
    .eq("status", "confirmed")
    .order("claimed_at")
    .limit(50);
  const sessions = await loadBookingDetails(admin, (data ?? []) as Booking[]);
  const requests = await loadBookingDetails(
    admin,
    (claimed ?? []) as Booking[],
  );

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
                <NoPromoBadge show={s.customerNoPromo} />
                {balanceDueCents(s.booking) > 0 &&
                  ` · balance due ${formatMoney(balanceDueCents(s.booking), s.booking.currency)}`}
              </p>
              {s.booking.notes && (
                <p className="mt-1 text-bark">{s.booking.notes}</p>
              )}
              {s.offered && (
                <p className="mt-1 text-leaf">Offered to the team</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {requests.length > 0 && (
        <>
          <h2 className="pt-2 font-medium text-ink">Requests you claimed</h2>
          <ul className="divide-y divide-edge rounded-lg border border-edge">
            {requests.map((r) => (
              <li key={r.booking.id} className="p-4 text-sm">
                <p className="text-ink">
                  {serviceLabel(r)} for {r.customerName}
                  <NoPromoBadge show={r.customerNoPromo} />
                </p>
                {r.booking.notes && (
                  <p className="mt-1 whitespace-pre-wrap text-bark">
                    {r.booking.notes}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="text-sm text-bark">
        Finished a mix, photos or video?{" "}
        <Link href="/admin/deliver" className="underline hover:text-leaf">
          Deliver files to the customer
        </Link>
        .
      </p>
      <p className="text-sm text-bark">
        Can&apos;t make one? Offer it to the team from{" "}
        <Link href="/admin" className="underline hover:text-leaf">
          the team portal
        </Link>
        .
      </p>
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

async function CustomerBookings({ user }: { user: SessionUser }) {
  // User-scoped client: row level security limits this to their own rows.
  const supabase = await createClient();
  const [{ data: bookings }, { data: services }] = await Promise.all([
    supabase
      .from("bookings")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50),
    supabase.from("services").select("id, name, needs_client_files"),
  ]);
  const svc = (services ?? []) as Pick<
    Service,
    "id" | "name" | "needs_client_files"
  >[];
  const needsFiles = new Set(
    svc.filter((s) => s.needs_client_files).map((s) => s.id),
  );
  const names = new Map(svc.map((s) => [s.id, s.name]));
  const rows = ((bookings ?? []) as Booking[]).filter(
    (b) => b.status !== "expired",
  );
  // Ids come from the user-scoped query above, so these are their own bookings.
  const withFiles = rows.filter(
    (b) => b.status === "confirmed" || b.status === "completed",
  );
  const ids = withFiles.map((b) => b.id);
  const [files, links] = await Promise.all([
    r2Configured()
      ? loadFiles(createAdminClient(), ids)
      : Promise.resolve(new Map<string, BookingFile[]>()),
    loadLinks(createAdminClient(), ids),
  ]);

  return (
    <section id="files" className="space-y-3">
      <h2 className="font-medium text-ink">Your bookings</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-bark">No bookings yet.</p>
      ) : (
        <ul className="divide-y divide-edge rounded-lg border border-edge">
          {rows.map((b) => (
            <li key={b.id} className="space-y-3 p-4 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <p className="text-ink">
                    {formatWhen(b, publicEnv.studioTimezone)}
                  </p>
                  <p className="text-bark">
                    {names.get(b.service_id) ?? "Session"}
                    {b.hours ? ` (${b.hours} hr)` : ""} · {paymentSummary(b)}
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
              </div>
              {withFiles.includes(b) &&
                (() => {
                  const list = files.get(b.id) ?? [];
                  const sent = links.get(b.id) ?? [];
                  const required = needsFiles.has(b.service_id);
                  const hasClientFiles = list.some(
                    (f: BookingFile) =>
                      f.kind === "client" && f.status === "ready",
                  );
                  const missing =
                    required && !hasClientFiles && sent.length === 0;
                  return (
                    <details
                      open={list.length > 0 || sent.length > 0 || missing}
                      className="rounded-md border border-edge p-3"
                    >
                      <summary className="cursor-pointer text-ink">
                        Files
                        {list.length + sent.length
                          ? ` (${list.length + sent.length})`
                          : ""}
                        {missing && (
                          <span className="text-red-700">
                            {" "}
                            · we need your files
                          </span>
                        )}
                      </summary>
                      <div className="mt-3 space-y-4">
                        <BookingFiles
                          booking={b}
                          files={list}
                          viewer={{ id: user.id, staff: false, admin: false }}
                          returnTo="/dashboard"
                        />
                        <ClientMaterial
                          booking={b}
                          links={sent}
                          hasClientFiles={hasClientFiles}
                          required={required}
                          viewer={{ id: user.id, staff: false }}
                          returnTo="/dashboard"
                          uploader={
                            r2Configured() ? (
                              <FileUploader
                                bookingId={b.id}
                                kinds={[
                                  { kind: "client", label: "Your files" },
                                ]}
                                maxBytes={MAX_CLIENT_UPLOAD_BYTES}
                                buttonClass="inline-block cursor-pointer rounded-md border border-edge px-3 py-1 text-ink/85 hover:border-leaf"
                              />
                            ) : undefined
                          }
                        />
                      </div>
                    </details>
                  );
                })()}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

async function Dashboard({
  searchParams,
}: {
  searchParams: PageProps<"/dashboard">["searchParams"];
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/dashboard");
  const notice = FILE_NOTICES[String((await searchParams).notice ?? "")];

  return (
    <div className="space-y-8">
      {notice && (
        <p
          role="status"
          className="rounded-md border border-edge px-4 py-3 text-sm text-ink/85"
        >
          {notice}
        </p>
      )}
      <CalendarSummary user={user} />
      {isStaff(user) && <UpForGrabs />}
      {isStaff(user) && <StaffSessions user={user} />}
      <CustomerBookings user={user} />
      <p className="text-sm text-bark">
        <Link href="/account" className="underline hover:text-leaf">
          Manage your account, sign-in methods and calendars
        </Link>
      </p>
    </div>
  );
}

export default function DashboardPage({
  searchParams,
}: PageProps<"/dashboard">) {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold text-ink">Dashboard</h1>
      <Suspense fallback={<PageLoader />}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
