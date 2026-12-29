import { updateCalendarSettings } from "@/app/account/calendar-actions";
import { isStaff, type SessionUser } from "@/lib/auth";
import { calendarReady } from "@/lib/availability/calendars";
import type { ReturnPath } from "@/lib/google/return-path";
import { createAdminClient } from "@/lib/supabase/server";

export const CALENDAR_MESSAGES: Record<string, string> = {
  linked: "Google Calendar connected.",
  renewed: "Google Calendar reconnected.",
  saved: "Calendar settings saved.",
  unlinked: "Google Calendar disconnected.",
  denied: "Google sign-in was cancelled.",
  missing_permission:
    "Calendar access wasn't granted. Connect again and leave the calendar boxes ticked.",
  invalid_state: "That attempt expired. Please try again.",
  error: "Something went wrong with Google Calendar. Please try again.",
  google_config:
    "Google rejected the site's credentials, so the calendar wasn't connected. The Google client ID or secret set on the server doesn't match the OAuth client in Google Cloud.",
  save_failed:
    "Google signed you in, but the calendar couldn't be saved. Please try again; if it keeps happening, contact info@madebystress.com.",
};

const primaryButton =
  "inline-block rounded-md bg-forest px-4 py-2 text-sm font-medium text-white hover:bg-forest-deep";

/**
 * The signed-in person's connected Google accounts, with switches for each,
 * and a button to connect another. Tokens are never read here: only safe
 * columns leave the database.
 */
export async function CalendarConnections({
  user,
  returnPath,
}: {
  user: SessionUser;
  returnPath: ReturnPath;
}) {
  const { data } = await createAdminClient()
    .from("calendar_connections")
    .select(
      "id, user_id, google_email, can_check, check_conflicts, add_sessions, is_active",
    )
    .eq("user_id", user.id)
    .order("created_at");
  const conns = data ?? [];
  const staff = isStaff(user);
  const connect = `/api/google/oauth/start?return=${returnPath}`;

  return (
    <div className="space-y-4">
      <p className="text-sm text-bark">
        {staff
          ? "Connect the Google Calendars you use. Clients can't book you over anything on a calendar set to block bookings (they never see what your events are), and the sessions you run are added for you."
          : "Connect a Google Calendar and your confirmed sessions are added to it automatically."}
      </p>

      {staff && conns.length > 0 && !calendarReady(user.id, conns) && (
        <p role="alert" className="text-sm text-red-700">
          {conns.some((c) => c.check_conflicts && !c.is_active)
            ? "A calendar that blocks bookings needs reconnecting. Until then, sessions that need you can't be booked."
            : "No calendar is set to block bookings yet, so sessions that need you can't be booked."}
        </p>
      )}

      {conns.length > 0 && (
        <ul className="divide-y divide-edge rounded-lg border border-edge">
          {conns.map((c) => (
            <li key={c.id} className="space-y-3 p-4 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium text-ink">{c.google_email}</p>
                <p className={c.is_active ? "text-leaf" : "text-red-700"}>
                  {c.is_active ? "Connected" : "Needs reconnecting"}
                </p>
              </div>
              <form action={updateCalendarSettings} className="space-y-2">
                <input type="hidden" name="connectionId" value={c.id} />
                <input type="hidden" name="return" value={returnPath} />
                <label className="flex items-center gap-2 text-ink/85">
                  <input
                    type="checkbox"
                    name="addSessions"
                    defaultChecked={c.add_sessions}
                  />
                  {staff ? "Add the sessions I run" : "Add my sessions"}
                </label>
                {staff &&
                  (c.can_check ? (
                    <label className="flex items-center gap-2 text-ink/85">
                      <input
                        type="checkbox"
                        name="checkConflicts"
                        defaultChecked={c.check_conflicts}
                      />
                      Block bookings when I&apos;m busy
                    </label>
                  ) : (
                    <p className="text-xs text-bark">
                      Reconnect this account to let it block bookings when
                      you&apos;re busy.
                    </p>
                  ))}
                <button
                  type="submit"
                  className="cursor-pointer rounded-md border border-leaf px-3 py-1.5 text-leaf hover:bg-moss"
                >
                  Save
                </button>
              </form>
              <div className="flex flex-wrap items-center gap-4">
                {(!c.is_active || (staff && !c.can_check)) && (
                  <a
                    href={connect}
                    className="text-leaf underline hover:text-forest"
                  >
                    Reconnect
                  </a>
                )}
                <DisconnectButton connectionId={c.id} returnPath={returnPath} />
              </div>
            </li>
          ))}
        </ul>
      )}

      <a href={connect} className={primaryButton}>
        {conns.length
          ? "Connect another Google Calendar"
          : "Connect Google Calendar"}
      </a>
    </div>
  );
}

export function DisconnectButton({
  connectionId,
  returnPath,
  label = "Disconnect",
}: {
  connectionId: string;
  returnPath: ReturnPath;
  label?: string;
}) {
  return (
    <form action="/api/google/disconnect" method="post">
      <input type="hidden" name="connectionId" value={connectionId} />
      <input type="hidden" name="return" value={returnPath} />
      <button
        type="submit"
        className="cursor-pointer text-bark underline hover:text-red-700"
      >
        {label}
      </button>
    </form>
  );
}

/** One-line status banner for `?calendar=…` after a connect/disconnect. */
export function CalendarNotice({ status }: { status: string | undefined }) {
  const message = status ? CALENDAR_MESSAGES[status] : undefined;
  if (!message) return null;
  const bad = !["linked", "renewed", "saved", "unlinked"].includes(status!);
  return (
    <p
      role={bad ? "alert" : "status"}
      className={`rounded-md border px-4 py-3 text-sm ${bad ? "border-red-300 bg-red-50 text-red-800" : "border-edge bg-moss text-leaf"}`}
    >
      {message}
    </p>
  );
}
