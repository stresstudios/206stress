import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser, isStaff } from "@/lib/auth";
import { loadBookingDetails } from "@/lib/bookings";
import { serviceLabel } from "@/lib/booking-detail";
import { BookingActions, EditBalance } from "./booking-actions";
import { publicEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { formatMoney, formatWhen } from "@/lib/time";
import {
  balanceDueCents,
  MANUAL_METHOD_LABEL,
  type Booking,
  type Payment,
  type Profile,
  type Service,
  type ServiceAddon,
} from "@/lib/types";
import {
  CalendarConnections,
  CalendarNotice,
  DisconnectButton,
} from "@/components/calendar-connections";
import { QuoteForm } from "@/components/quote-form";
import { calendarReady } from "@/lib/availability/calendars";
import { formatPhone } from "@/lib/phone";
import {
  addTeamMember,
  createManualBooking,
  markBalancePaid,
  requestBalance,
  setQuotedPrice,
  setAddonPrice,
  setServiceMaxHours,
  setServicePrices,
  setServiceStaff,
  setUserRole,
  undoManualPayment,
} from "./actions";

export const metadata: Metadata = {
  title: "Admin",
  robots: { index: false },
};

const NOTICES: Record<string, string> = {
  paid: "Marked as paid. The finance channel and tracking sheet have been updated.",
  quoted:
    "Final price set. The client has been emailed their quote and the balance left after their deposit.",
  undone: "Payment removed and the balance restored.",
  already_undone: "That payment had already been removed.",
  invalid_amount:
    "Check the amount: it must be more than $0 and no more than what is owed.",
  nothing_due:
    "Nothing is owed on that booking any more. It may have just been paid.",
  quote_pending: "Set the final price before marking the balance paid.",
  not_payable:
    "That booking isn't confirmed, so there is no balance to collect.",
  not_quotable: "That booking already has a final price.",
  requested: "Payment request emailed to the client.",
  email_off:
    "Customer emails aren't switched on yet (RESEND_API_KEY and EMAIL_FROM).",
  email_failed:
    "The email didn't go out. Check the client has an email address on their account, then try again.",
  role_saved: "Role saved.",
  staff_saved:
    "Saved. Customers now see times when any one of the people ticked is free, and each booking goes to one of them.",
  offered:
    "Offered to the team. You stay on it until someone takes it. The team was alerted.",
  offer_withdrawn:
    "Offer withdrawn. The session stays with its current team member.",
  taken:
    "It's yours. The session was moved to your calendar and the team was alerted.",
  take_busy:
    "You can't take that one: you already have something on your calendar then.",
  take_no_calendar:
    "Connect a Google Calendar set to block bookings before taking sessions, so clashes can be checked.",
  take_calendar_down:
    "Google Calendar couldn't be reached to check you're free. Try again shortly.",
  not_offered:
    "That session isn't up for grabs any more. Someone may have just taken it.",
  already_on_session: "You're already on that session.",
  claimed: "Claimed. The request is yours and the team was alerted.",
  already_claimed: "Someone else claimed that request first.",
  released: "Released. The request is open for the team to claim again.",
  price_saved:
    "Balance updated. The deposit they paid is unchanged; they now owe the new amount.",
  not_editable:
    "Only bookings with a balance still owed can be edited. Paid-in-full bookings, and quotes still waiting for a price, can't.",
  deposit_too_high: "The deposit can't be more than the price.",
  invalid_price: "Check the price: use dollars and cents, like 120 or 99.50.",
  prices_saved:
    "Prices saved. New bookings use them; existing bookings keep their price.",
  removed: "Removed from the team. They keep their customer account.",
  team_added: "Added to the team.",
  team_not_found:
    "No account found with that email or phone number. They need to sign up on the site first.",
  error: "Something went wrong. Nothing was changed; please try again.",
  marked_done: "Marked as done.",
  paid_in_person:
    "Marked paid at the studio. The client's final files are unlocked and the finance channel has been told.",
  paid_and_done:
    "Marked paid and done. The client's final files are unlocked and the finance channel has been told.",
  already_paid: "Someone already marked that booking paid.",
  paid_undone:
    "No longer marked paid. The client's final files are locked again.",
  reopened: "Booking reopened.",
  booking_cancelled:
    "Booking cancelled. The time is free again, it's off the calendars, and the team was alerted. Refund anything owed in Square.",
  booking_deleted: "Booking deleted.",
  delete_paid:
    "Paid bookings can't be deleted, so payment records are kept. Cancel it instead.",
  manual_added:
    "Cash booking added. It's on the team's calendar, the team was alerted, and the client gets the usual confirmation and reminder.",
  manual_no_account:
    "No account found with that email or phone. The client needs to sign up on the site first.",
  manual_inactive:
    "That client's account isn't active, so they can't be booked.",
  manual_invalid:
    "Check the booking details: service, date and start time are all needed.",
  manual_hours: "Enter how many hours the session runs.",
  manual_past: "That time has already passed. Pick a time in the future.",
  manual_no_team:
    "Nobody is set to run that service yet. Tick someone under Who runs each session.",
  manual_busy:
    "Nobody who can run it is free then. They have a session or something on their Google Calendar.",
  status_stale:
    "That booking changed in the meantime. Check its status and try again.",
};

const input = "rounded-md border border-edge bg-field px-2 py-1 text-ink";
const smallButton =
  "cursor-pointer rounded-md border border-edge px-3 py-1 text-ink/85 hover:border-leaf";

const dollars = (cents: number | null) =>
  cents === null ? "" : (cents / 100).toFixed(2);

/** Price fields for one service, matching how it is priced. */
function PriceForm({ service: s }: { service: Service }) {
  const money = (
    name: string,
    label: string,
    value: number | null,
    required: boolean,
  ) => (
    <label className="flex items-center gap-1 text-bark">
      <span>{label} $</span>
      <input
        name={name}
        inputMode="decimal"
        required={required}
        pattern="\d+(\.\d{1,2})?"
        defaultValue={dollars(value)}
        placeholder={required ? undefined : "None"}
        aria-label={`${label} for ${s.name}`}
        className={`${input} w-24`}
      />
    </label>
  );
  return (
    <form
      action={setServicePrices}
      className="flex flex-wrap items-center gap-3"
    >
      <input type="hidden" name="serviceId" value={s.id} />
      <span className="min-w-40 text-ink">{s.name}</span>
      {s.pricing === "quote" ? (
        money("deposit", "Deposit", s.fixed_deposit_cents, true)
      ) : (
        <>
          {money(
            "price",
            s.pricing === "hourly" ? "Per hour" : "Price",
            s.price_cents,
            true,
          )}
          {money("deposit", "Fixed deposit", s.fixed_deposit_cents, false)}
          <label className="flex items-center gap-1 text-bark">
            <span>or deposit</span>
            <input
              type="number"
              name="depositPercent"
              min={1}
              max={100}
              defaultValue={s.deposit_percent}
              aria-label={`Deposit percent for ${s.name}`}
              className={`${input} w-16`}
            />
            <span>%</span>
          </label>
        </>
      )}
      <button type="submit" className={smallButton}>
        Save
      </button>
    </form>
  );
}

async function Admin({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; calendar?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/admin");
  if (!isStaff(user)) redirect("/dashboard");
  const isAdmin = user.role === "admin";
  const params = await searchParams;
  const notice = NOTICES[params.notice ?? ""];

  const admin = createAdminClient();
  const monthAgo = new Date();
  monthAgo.setDate(monthAgo.getDate() - 30);
  const [
    profilesRes,
    connsRes,
    bookingsRes,
    requestsRes,
    servicesRes,
    balancesRes,
    manualRes,
    assignedRes,
    pastRes,
    cancelledRes,
    allServicesRes,
    addonsRes,
    finishedRequestsRes,
  ] = await Promise.all([
    // The team only. Customers appear on this page only through their bookings.
    admin
      .from("profiles")
      .select("*")
      .in("role", ["employee", "admin"])
      .order("role", { ascending: false })
      .order("email")
      .limit(200),
    admin
      .from("calendar_connections")
      .select(
        "id, user_id, google_email, check_conflicts, add_sessions, is_active, last_error",
      )
      .order("created_at"),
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
    admin
      .from("services")
      .select("*")
      .eq("scheduling", "slot")
      .order("sort_order"),
    // Anything still owed (or overpaid), plus quotes waiting for a price.
    admin
      .from("bookings")
      .select("*")
      .in("status", ["confirmed", "completed"])
      .or("balance_cents.neq.0,quote_required.eq.true")
      // Cash bookings are marked paid from their own buttons instead.
      .eq("pay_in_person", false)
      .order("confirmed_at")
      .limit(200),
    admin
      .from("payments")
      .select("*")
      .neq("method", "square")
      .order("created_at", { ascending: false })
      .limit(20),
    admin.from("service_staff").select("service_id, staff_id"),
    // Sessions from the last 30 days, to mark done or look back on.
    admin
      .from("bookings")
      .select("*")
      .in("status", ["confirmed", "completed", "cancelled"])
      .lt("ends_at", new Date().toISOString())
      .gte("ends_at", monthAgo.toISOString())
      .order("ends_at", { ascending: false })
      .limit(100),
    // Cancelled sessions that would still have been upcoming.
    admin
      .from("bookings")
      .select("*")
      .eq("status", "cancelled")
      .gte("ends_at", new Date().toISOString())
      .order("starts_at")
      .limit(50),
    admin
      .from("services")
      .select("*")
      .eq("is_active", true)
      .order("sort_order"),
    admin.from("service_addons").select("*").order("sort_order"),
    // Requests (mixing, mastering...) have no session date, so finished or
    // cancelled ones would otherwise drop off this page entirely.
    admin
      .from("bookings")
      .select("*")
      .in("status", ["completed", "cancelled"])
      .is("starts_at", null)
      .gte("updated_at", monthAgo.toISOString())
      .order("updated_at", { ascending: false })
      .limit(100),
  ]);
  const slotServices = (servicesRes.data ?? []) as Service[];
  const hourlyServices = slotServices.filter((s) => s.pricing === "hourly");
  const profiles = (profilesRes.data ?? []) as Profile[];
  const assigned = new Map<string, Set<string>>();
  for (const r of assignedRes.data ?? []) {
    const set = assigned.get(r.service_id as string) ?? new Set<string>();
    set.add(r.staff_id as string);
    assigned.set(r.service_id as string, set);
  }
  const allConns = connsRes.data ?? [];
  const connsByUser = new Map<string, typeof allConns>();
  for (const c of allConns) {
    connsByUser.set(c.user_id, [...(connsByUser.get(c.user_id) ?? []), c]);
  }
  // "Linked" here means bookable: at least one working calendar that blocks bookings.
  const linked = new Map(
    profiles.map((p) => [
      p.id,
      calendarReady(p.id, connsByUser.get(p.id) ?? []),
    ]),
  );
  const bookings = await loadBookingDetails(
    admin,
    (bookingsRes.data ?? []) as Booking[],
  );
  const requests = await loadBookingDetails(
    admin,
    (requestsRes.data ?? []) as Booking[],
  );
  const past = await loadBookingDetails(admin, [
    ...((cancelledRes.data ?? []) as Booking[]),
    ...((pastRes.data ?? []) as Booking[]),
    ...((finishedRequestsRes.data ?? []) as Booking[]),
  ]);
  // Paid bookings are cancelled, not deleted, so payment records are kept.
  const canDelete = (b: Booking) => isAdmin && b.amount_paid_cents === 0;
  const actionsFor = (d: (typeof bookings)[number]) => (
    <BookingActions
      detail={d}
      viewerId={user.id}
      isAdmin={isAdmin}
      canDelete={canDelete(d.booking)}
    />
  );
  const upForGrabs = bookings.filter(
    (d) => d.offered && d.booking.status === "confirmed",
  );
  const unclaimed = requests.filter((d) => !d.booking.claimed_by);
  const allServices = (allServicesRes.data ?? []) as Service[];
  const addons = (addonsRes.data ?? []) as ServiceAddon[];
  const balances = await loadBookingDetails(
    admin,
    (balancesRes.data ?? []) as Booking[],
  );
  const manual = (manualRes.data ?? []) as Payment[];
  const { data: manualBookings } = manual.length
    ? await admin
        .from("bookings")
        .select("*")
        .in("id", [...new Set(manual.map((p) => p.booking_id))])
    : { data: [] };
  const manualDetails = new Map(
    (await loadBookingDetails(admin, (manualBookings ?? []) as Booking[])).map(
      (d) => [d.booking.id, d],
    ),
  );
  const nameOf = (id: string | null) => {
    const p = profiles.find((x) => x.id === id);
    return p?.full_name || p?.email || "staff";
  };
  const tz = publicEnv.studioTimezone;
  const dateFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <div className="space-y-10">
      <AdminNav isAdmin={isAdmin} />
      {notice && (
        <p
          role="status"
          className="rounded-md border border-edge px-4 py-3 text-sm text-ink/85"
        >
          {notice}
        </p>
      )}
      <CalendarNotice status={params.calendar} />
      <Link
        href="/admin/deliver"
        className="flex items-center justify-between rounded-lg border border-edge p-4 text-sm hover:border-leaf"
      >
        <span>
          <span className="block font-medium text-ink">Deliver files</span>
          <span className="text-bark">
            Send mixes, full songs, tagged previews, photos and videos to a
            customer.
          </span>
        </span>
        <span className="text-leaf">Open →</span>
      </Link>

      <section id="work" className="space-y-3">
        <h2 className="font-medium text-ink">Up for grabs</h2>
        <p className="text-sm text-bark">
          Sessions a team member has offered up, and paid requests nobody has
          claimed yet. First to take one gets it.
        </p>
        {upForGrabs.length === 0 && unclaimed.length === 0 ? (
          <p className="text-sm text-bark">Nothing to pick up.</p>
        ) : (
          <ul className="divide-y divide-edge rounded-lg border border-edge">
            {[...upForGrabs, ...unclaimed].map((d) => (
              <li
                key={d.booking.id}
                className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
              >
                <div>
                  <p className="text-ink">
                    {serviceLabel(d)} for {d.customerName}
                  </p>
                  <p className="text-bark">
                    {d.booking.starts_at
                      ? `${formatWhen(d.booking, tz)} · offered by ${d.staffNames.join(", ")}`
                      : "Paid request, not claimed yet"}
                  </p>
                </div>
                {actionsFor(d)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="balances" className="space-y-3">
        <h2 className="font-medium text-ink">Balances due</h2>
        <p className="text-sm text-bark">
          Clients can pay these online from My bookings. If they paid you
          another way, mark it here. Leave the amount blank to mark the whole
          balance paid.
        </p>
        {balances.length === 0 ? (
          <p className="text-sm text-bark">Nothing owed.</p>
        ) : (
          <ul className="divide-y divide-edge rounded-lg border border-edge">
            {balances.map((d) => {
              const b = d.booking;
              const due = balanceDueCents(b);
              return (
                <li key={b.id} className="space-y-3 p-4 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <p className="text-ink">
                        {serviceLabel(d)} for {d.customerName}
                      </p>
                      <p className="text-bark">
                        {formatWhen(b, tz)} · paid{" "}
                        {formatMoney(b.amount_paid_cents, b.currency)}
                        {b.quote_required
                          ? " deposit"
                          : b.quoted_at
                            ? ` of ${formatMoney(b.total_cents, b.currency)} quote`
                            : ` of ${formatMoney(b.total_cents, b.currency)}`}
                      </p>
                      <p className="text-bark">
                        {[d.customerEmail, formatPhone(d.customerPhone)]
                          .filter(Boolean)
                          .join(" · ") || "No contact details"}
                        {b.balance_requested_at &&
                          ` · payment requested ${dateFmt.format(new Date(b.balance_requested_at))}`}
                      </p>
                    </div>
                    <p className="font-semibold text-ink">
                      {b.quote_required
                        ? "Quote needed"
                        : b.balance_cents < 0
                          ? `Overpaid ${formatMoney(-b.balance_cents, b.currency)}`
                          : `${formatMoney(due, b.currency)} due`}
                    </p>
                  </div>

                  {b.quote_required ? (
                    <QuoteForm
                      bookingId={b.id}
                      customerName={d.customerName}
                      depositCents={b.amount_paid_cents}
                      currency={b.currency}
                      action={setQuotedPrice}
                      inputClass={input}
                      buttonClass={smallButton}
                    />
                  ) : b.balance_cents < 0 ? (
                    <p className="text-bark">
                      Refund the difference in the Square Dashboard.
                    </p>
                  ) : (
                    <form
                      action={markBalancePaid}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input type="hidden" name="bookingId" value={b.id} />
                      <label className="flex items-center gap-2 text-bark">
                        <span>$</span>
                        <input
                          name="amount"
                          inputMode="decimal"
                          pattern="\d+(\.\d{1,2})?"
                          placeholder={(due / 100).toFixed(2)}
                          aria-label={`Amount received from ${d.customerName}`}
                          className={`${input} w-24`}
                        />
                      </label>
                      <select
                        name="method"
                        defaultValue="cash"
                        aria-label="How they paid"
                        className={input}
                      >
                        {Object.entries(MANUAL_METHOD_LABEL).map(
                          ([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ),
                        )}
                      </select>
                      <input
                        name="note"
                        maxLength={200}
                        placeholder="Note (optional)"
                        aria-label="Note"
                        className={`${input} min-w-0 flex-1`}
                      />
                      <button type="submit" className={smallButton}>
                        Mark paid
                      </button>
                    </form>
                  )}
                  {isAdmin && <EditBalance booking={b} />}
                  {!b.quote_required && b.balance_cents > 0 && (
                    <form action={requestBalance}>
                      <input type="hidden" name="bookingId" value={b.id} />
                      <button
                        type="submit"
                        className="cursor-pointer text-leaf underline"
                      >
                        {b.balance_requested_at
                          ? "Email the payment request again"
                          : `Email ${d.customerName.split(" ")[0]} a payment request`}
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section id="paid" className="space-y-3">
        <h2 className="font-medium text-ink">Marked paid by staff</h2>
        {manual.length === 0 ? (
          <p className="text-sm text-bark">No payments recorded by hand yet.</p>
        ) : (
          <ul className="divide-y divide-edge rounded-lg border border-edge">
            {manual.map((p) => {
              const d = manualDetails.get(p.booking_id);
              const voided = p.status !== "completed";
              return (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
                >
                  <div className={voided ? "opacity-50" : undefined}>
                    <p className="text-ink">
                      <span className={voided ? "line-through" : undefined}>
                        {formatMoney(p.amount_cents, p.currency)}
                      </span>{" "}
                      {p.method !== "square" &&
                        MANUAL_METHOD_LABEL[p.method].toLowerCase()}{" "}
                      from {d?.customerName ?? "a client"}
                      {d && (
                        <span className="text-bark"> · {serviceLabel(d)}</span>
                      )}
                    </p>
                    <p className="text-bark">
                      {dateFmt.format(new Date(p.created_at))} by{" "}
                      {nameOf(p.recorded_by)}
                      {p.note && ` · ${p.note}`}
                      {voided && " · removed"}
                    </p>
                  </div>
                  {isAdmin && !voided && (
                    <form action={undoManualPayment}>
                      <input type="hidden" name="paymentId" value={p.id} />
                      <button type="submit" className={smallButton}>
                        Undo
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {isAdmin && (
        <section id="manual" className="space-y-3">
          <h2 className="font-medium text-ink">Add a cash booking</h2>
          <p className="text-sm text-bark">
            For clients paying in person. Nothing is charged or owed on the
            site: the booking is there for the team alert, calendars, and the
            client&apos;s confirmation and reminder. The client needs an active
            account on the site.
          </p>
          <form
            action={createManualBooking}
            className="grid gap-3 rounded-lg border border-edge p-4 text-sm sm:grid-cols-2"
          >
            <label className="space-y-1">
              <span className="block text-bark">
                Client&apos;s email or phone
              </span>
              <input
                name="who"
                required
                maxLength={200}
                className={`${input} w-full`}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-bark">Service</span>
              <select name="serviceId" required className={`${input} w-full`}>
                {slotServices.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.pricing === "hourly"
                      ? " (hourly)"
                      : ` (${s.duration_minutes} min)`}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-bark">Date</span>
              <input
                type="date"
                name="date"
                required
                className={`${input} w-full`}
              />
            </label>
            <div className="flex gap-3">
              <label className="flex-1 space-y-1">
                <span className="block text-bark">Start time</span>
                <input
                  type="time"
                  name="time"
                  required
                  step={300}
                  className={`${input} w-full`}
                />
              </label>
              <label className="w-24 space-y-1">
                <span className="block text-bark">Hours</span>
                <input
                  type="number"
                  name="hours"
                  min={1}
                  max={24}
                  step={1}
                  placeholder="Hourly"
                  className={`${input} w-full`}
                />
              </label>
            </div>
            <label className="space-y-1">
              <span className="block text-bark">Who runs it</span>
              <select
                name="staffId"
                defaultValue=""
                className={`${input} w-full`}
              >
                <option value="">Whoever is free (least busy)</option>
                {profiles
                  .filter((p) => p.is_active)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name || p.email}
                    </option>
                  ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-bark">Notes (optional)</span>
              <input
                name="notes"
                maxLength={2000}
                className={`${input} w-full`}
              />
            </label>
            <p className="text-bark sm:col-span-2">
              Times are studio time ({tz.replace("_", " ")}). Hours are only
              needed for hourly services.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
              <label className="flex items-center gap-2 text-ink/85">
                <input
                  type="checkbox"
                  name="emailClient"
                  defaultChecked
                  className="accent-forest"
                />
                Email the client a confirmation
              </label>
              <button type="submit" className={smallButton}>
                Add booking
              </button>
            </div>
          </form>
        </section>
      )}

      <section id="upcoming" className="space-y-3">
        <h2 className="font-medium text-ink">Upcoming bookings</h2>
        {bookings.length === 0 ? (
          <p className="text-sm text-bark">Nothing upcoming.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-edge">
            <table className="w-full text-left text-sm">
              <thead className="text-bark">
                <tr>
                  {[
                    "When",
                    "Session",
                    "Client",
                    "Team",
                    "Paid",
                    "Status",
                    "",
                  ].map((h) => (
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
                    <td className="px-4 py-2">
                      {b.staffNames.join(", ") || "Unassigned"}
                      {b.offered && (
                        <span className="text-leaf"> · up for grabs</span>
                      )}
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {b.booking.pay_in_person
                        ? b.booking.paid_in_person_at
                          ? "Paid at the studio"
                          : "Cash, not paid yet"
                        : `${formatMoney(b.booking.amount_paid_cents, b.booking.currency)} / ${formatMoney(b.booking.total_cents, b.booking.currency)}`}
                    </td>
                    <td className="px-4 py-2">
                      {b.booking.status === "confirmed"
                        ? "Confirmed"
                        : "Awaiting payment"}
                    </td>
                    <td className="px-4 py-2">{actionsFor(b)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 id="past" className="font-medium text-ink">
          Past and cancelled sessions
        </h2>
        <p className="text-sm text-bark">
          The last 30 days, including finished requests like mixing and
          mastering. Mark finished sessions as done, and cash bookings as paid.
        </p>
        {past.length === 0 ? (
          <p className="text-sm text-bark">Nothing in the last 30 days.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-edge">
            <table className="w-full text-left text-sm">
              <thead className="text-bark">
                <tr>
                  {["When", "Session", "Client", "Paid", "Status", ""].map(
                    (h) => (
                      <th key={h} className="px-4 py-2 font-normal">
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-edge text-ink/85">
                {past.map((b) => (
                  <tr key={b.booking.id}>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {formatWhen(b.booking, publicEnv.studioTimezone)}
                    </td>
                    <td className="px-4 py-2">{serviceLabel(b)}</td>
                    <td className="px-4 py-2">{b.customerName}</td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {b.booking.pay_in_person
                        ? b.booking.paid_in_person_at
                          ? "Paid at the studio"
                          : "Cash, not paid yet"
                        : `${formatMoney(b.booking.amount_paid_cents, b.booking.currency)} / ${formatMoney(b.booking.total_cents, b.booking.currency)}`}
                    </td>
                    <td className="px-4 py-2">
                      {b.booking.status === "confirmed"
                        ? "Needs marking done"
                        : b.booking.status === "completed"
                          ? "Done"
                          : "Cancelled"}
                    </td>
                    <td className="px-4 py-2">{actionsFor(b)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section id="requests" className="space-y-3">
        <h2 className="font-medium text-ink">Open requests</h2>
        {requests.length === 0 ? (
          <p className="text-sm text-bark">No paid requests waiting.</p>
        ) : (
          <ul className="divide-y divide-edge rounded-lg border border-edge">
            {requests.map((r) => (
              <li key={r.booking.id} className="space-y-1 p-4 text-sm">
                <p className="text-ink">
                  {serviceLabel(r)} for {r.customerName}
                  {r.customerEmail && (
                    <span className="text-bark"> ({r.customerEmail})</span>
                  )}
                </p>
                <p className="text-bark">
                  {r.booking.quote_required
                    ? `${formatMoney(r.booking.amount_paid_cents, r.booking.currency)} deposit paid, quote needed`
                    : `Paid ${formatMoney(r.booking.amount_paid_cents, r.booking.currency)} of ${formatMoney(r.booking.total_cents, r.booking.currency)}`}
                </p>
                <p
                  className={r.booking.claimed_by ? "text-ink/85" : "text-leaf"}
                >
                  {r.booking.claimed_by
                    ? `Claimed by ${r.staffNames.join(", ")}`
                    : "Not claimed yet: first to claim it gets it"}
                </p>
                {r.booking.notes && (
                  <p className="whitespace-pre-wrap text-ink/85">
                    {r.booking.notes}
                  </p>
                )}
                <div className="pt-2">{actionsFor(r)}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 id="calendars" className="font-medium text-ink">
          Google Calendars
        </h2>
        <CalendarConnections user={user} returnPath="/admin" />
        {isAdmin && (
          <div className="space-y-2 pt-2">
            <h3 className="text-sm font-medium text-ink">Team calendars</h3>
            <ul className="divide-y divide-edge rounded-lg border border-edge">
              {profiles
                .filter((p) => p.is_active)
                .map((p) => {
                  const conns = connsByUser.get(p.id) ?? [];
                  return (
                    <li key={p.id} className="space-y-2 p-4 text-sm">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-ink">{p.full_name || p.email}</p>
                        <p
                          className={
                            linked.get(p.id) ? "text-leaf" : "text-red-700"
                          }
                        >
                          {linked.get(p.id)
                            ? "Bookable"
                            : "Can't be booked yet"}
                        </p>
                      </div>
                      {conns.length ? (
                        <ul className="space-y-1">
                          {conns.map((c) => (
                            <li
                              key={c.id}
                              className="flex flex-wrap items-center justify-between gap-2 text-bark"
                            >
                              <span>
                                {c.google_email} ·{" "}
                                {[
                                  c.check_conflicts && "blocks bookings",
                                  c.add_sessions && "gets sessions",
                                ]
                                  .filter(Boolean)
                                  .join(", ") || "connected only"}
                                {!c.is_active && (
                                  <span className="text-red-700">
                                    {" "}
                                    · needs reconnecting
                                  </span>
                                )}
                              </span>
                              {p.id !== user.id && (
                                <DisconnectButton
                                  connectionId={c.id}
                                  returnPath="/admin"
                                  label="Remove"
                                />
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-bark">
                          No calendar connected. They can connect one from their
                          account page.
                        </p>
                      )}
                    </li>
                  );
                })}
            </ul>
          </div>
        )}
      </section>

      {isAdmin && (
        <>
          <section className="space-y-3">
            <h2 id="sessions" className="font-medium text-ink">
              Who runs each session
            </h2>
            <p className="text-sm text-bark">
              Tick everyone who can run it. Customers see a time when any one of
              them is free on their Google Calendar, and the booking goes to
              whichever free person has the fewest upcoming sessions, so work is
              shared evenly. People without a calendar set to block bookings are
              skipped until they connect one.
            </p>
            <ul className="divide-y divide-edge rounded-lg border border-edge">
              {slotServices.map((s) => {
                const chosen = assigned.get(s.id) ?? new Set<string>();
                const team = profiles.filter((p) => p.is_active);
                const ready = team.filter(
                  (p) => chosen.has(p.id) && linked.get(p.id),
                );
                const unlinked = team.filter(
                  (p) => chosen.has(p.id) && !linked.get(p.id),
                );
                const status =
                  chosen.size === 0
                    ? "Not bookable: nobody assigned"
                    : !ready.length
                      ? "Not bookable: nobody ticked has a calendar blocking bookings"
                      : unlinked.length
                        ? `Bookable (skipping ${unlinked
                            .map((p) => p.full_name || p.email)
                            .join(", ")} until they connect a calendar)`
                        : "Bookable";
                return (
                  <li key={s.id} className="space-y-3 p-4 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-ink">{s.name}</p>
                      <p
                        className={
                          status.startsWith("Bookable")
                            ? "text-leaf"
                            : "text-red-700"
                        }
                      >
                        {status}
                      </p>
                    </div>
                    <form
                      action={setServiceStaff}
                      className="flex flex-wrap items-center gap-4"
                    >
                      <input type="hidden" name="serviceId" value={s.id} />
                      {team.map((p) => (
                        <label
                          key={p.id}
                          className="flex items-center gap-2 text-ink"
                        >
                          <input
                            type="checkbox"
                            name="staffId"
                            value={p.id}
                            defaultChecked={chosen.has(p.id)}
                            className="accent-forest"
                          />
                          <span>
                            {p.full_name || p.email}
                            {!linked.get(p.id) && (
                              <span className="text-bark">
                                {" "}
                                (no calendar blocking bookings)
                              </span>
                            )}
                          </span>
                        </label>
                      ))}
                      <button type="submit" className={smallButton}>
                        Save
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
            <p className="text-sm text-bark">
              Team members link their Google Calendar from their dashboard.
            </p>
          </section>

          <section className="space-y-3">
            <h2 id="prices" className="font-medium text-ink">
              Prices
            </h2>
            <p className="text-sm text-bark">
              What customers pay from now on. Bookings already made keep their
              price; change one with Edit balance on the booking.
            </p>
            <ul className="divide-y divide-edge rounded-lg border border-edge">
              {allServices.map((s) => (
                <li key={s.id} className="space-y-3 p-4 text-sm">
                  <PriceForm service={s} />
                  {addons
                    .filter((a) => a.service_id === s.id)
                    .map((a) => (
                      <form
                        key={a.id}
                        action={setAddonPrice}
                        className="flex flex-wrap items-center gap-2 pl-4"
                      >
                        <input type="hidden" name="addonId" value={a.id} />
                        <span className="text-ink/85">Add-on: {a.name}</span>
                        <label className="flex items-center gap-1 text-bark">
                          <span>$</span>
                          <input
                            name="price"
                            inputMode="decimal"
                            required
                            pattern="\d+(\.\d{1,2})?"
                            defaultValue={(a.price_cents / 100).toFixed(2)}
                            aria-label={`Price of ${a.name}`}
                            className={`${input} w-24`}
                          />
                        </label>
                        <button type="submit" className={smallButton}>
                          Save
                        </button>
                      </form>
                    ))}
                </li>
              ))}
            </ul>
          </section>

          <section id="limits" className="space-y-3">
            <h2 className="font-medium text-ink">Session length limits</h2>
            <p className="text-sm text-bark">
              Longest session customers can book online. Leave blank for no
              limit.
            </p>
            <ul className="divide-y divide-edge rounded-lg border border-edge">
              {hourlyServices.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
                >
                  <div>
                    <p className="text-ink">{s.name}</p>
                    <p className="text-bark">
                      {s.min_hours} hr minimum ·{" "}
                      {s.max_hours ? `${s.max_hours} hr maximum` : "no maximum"}
                    </p>
                  </div>
                  <form
                    action={setServiceMaxHours}
                    className="flex items-center gap-2"
                  >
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
            <h2 id="team" className="font-medium text-ink">
              Team
            </h2>
            <ul className="divide-y divide-edge rounded-lg border border-edge">
              {profiles.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
                >
                  <div>
                    <p className="text-ink">{p.full_name || p.email}</p>
                    <p className="text-bark">
                      {[p.email, formatPhone(p.phone)]
                        .filter(Boolean)
                        .join(" · ")}{" "}
                      · calendar {linked.get(p.id) ? "ready" : "not ready"}
                    </p>
                  </div>
                  <form
                    action={setUserRole}
                    className="flex items-center gap-2"
                  >
                    <input type="hidden" name="userId" value={p.id} />
                    <select
                      name="role"
                      defaultValue={p.role}
                      aria-label={`Role for ${p.full_name || p.email}`}
                      disabled={p.id === user.id}
                      className="rounded-md border border-edge bg-field px-2 py-1 text-ink"
                    >
                      <option value="employee">Employee</option>
                      <option value="admin">Admin</option>
                      <option value="customer">Remove from team</option>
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
            <form
              action={addTeamMember}
              className="flex flex-wrap items-center gap-2 text-sm"
            >
              <input
                name="who"
                required
                placeholder="Email or phone they signed up with"
                aria-label="Email or phone number of the new team member"
                className={`${input} min-w-0 flex-1`}
              />
              <select
                name="role"
                defaultValue="employee"
                aria-label="Role"
                className={input}
              >
                <option value="employee">Employee</option>
                <option value="admin">Admin</option>
              </select>
              <button type="submit" className={smallButton}>
                Add to team
              </button>
            </form>
            <p className="text-sm text-bark">
              New team members sign up on the site like a customer first, then
              you add them here.
            </p>
          </section>
        </>
      )}
    </div>
  );
}

const NAV_TEAM: [string, string][] = [
  ["#work", "Up for grabs"],
  ["#upcoming", "Upcoming"],
  ["#requests", "Requests"],
  ["#past", "Past"],
  ["#balances", "Balances"],
  ["#paid", "Paid at studio"],
  ["#calendars", "Calendars"],
];
const NAV_ADMIN: [string, string][] = [
  ["#manual", "Add cash booking"],
  ["#sessions", "Who runs what"],
  ["#prices", "Prices"],
  ["#limits", "Length limits"],
  ["#team", "Team"],
];

/** Jump links to each part of this long page, kept on screen while scrolling. */
function AdminNav({ isAdmin }: { isAdmin: boolean }) {
  const link =
    "whitespace-nowrap rounded-md px-2.5 py-1 text-bark hover:bg-moss hover:text-ink";
  return (
    <nav
      aria-label="Admin sections"
      className="sticky top-0 z-10 -mx-4 border-b border-edge bg-white/95 px-4 py-2 backdrop-blur"
    >
      <div className="flex flex-wrap items-center gap-1 text-sm">
        <Link
          href="/admin/deliver"
          className="whitespace-nowrap rounded-md bg-forest px-2.5 py-1 font-medium text-white hover:bg-forest-deep"
        >
          Deliver files
        </Link>
        {NAV_TEAM.map(([href, label]) => (
          <a key={href} href={href} className={link}>
            {label}
          </a>
        ))}
        {isAdmin && (
          <>
            <span aria-hidden="true" className="mx-1 h-4 w-px bg-edge/40" />
            {NAV_ADMIN.map(([href, label]) => (
              <a key={href} href={href} className={link}>
                {label}
              </a>
            ))}
          </>
        )}
      </div>
    </nav>
  );
}

export default function AdminPage({ searchParams }: PageProps<"/admin">) {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold text-ink">Admin</h1>
      <Suspense fallback={<p className="text-bark">Loading…</p>}>
        <Admin searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
