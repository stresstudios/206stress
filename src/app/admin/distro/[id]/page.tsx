import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageLoader } from "@/components/spinning-logo";
import {
  Checklist,
  DISTRO_NOTICES,
  ReleaseEditor,
} from "@/app/distro/release-editor";
import { StatusBadge } from "@/app/distro/status-badge";
import { getSessionUser } from "@/lib/auth";
import { formatBytes } from "@/lib/delivery-rules";
import {
  ADMIN_MOVES,
  releaseDateWarning,
  releaseWarnings,
  STATUS_LABEL,
  submitProblems,
} from "@/lib/distro/rules";
import { loadRelease } from "@/lib/distro/server";
import { createAdminClient } from "@/lib/supabase/server";
import { addDistroNote, setReleaseStatus } from "../actions";

export const metadata: Metadata = {
  title: "Release review",
  robots: { index: false },
};

const when = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const MOVE_LABEL: Record<string, string> = {
  approved: "Approve",
  changes_requested: "Request changes",
  delivered: "Mark delivered to Symphonic",
  live: "Mark live in stores",
};

async function Review({
  params,
  searchParams,
}: PageProps<"/admin/distro/[id]">) {
  const user = await getSessionUser();
  const { id } = await params;
  if (!user) redirect(`/login?next=/admin/distro/${id}`);
  if (user.role !== "admin") redirect("/admin");
  const admin = createAdminClient();
  const b = await loadRelease(admin, id);
  if (!b) notFound();
  const { release: r, tracks, files, owner } = b;
  const notice = DISTRO_NOTICES[String((await searchParams).notice ?? "")];

  const [{ data: notes }, { data: events }] = await Promise.all([
    admin
      .from("distro_notes")
      .select("*")
      .eq("release_id", id)
      .order("created_at", { ascending: false }),
    admin
      .from("distro_events")
      .select("*")
      .eq("release_id", id)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);
  const people = [
    ...new Set(
      [
        ...(notes ?? []).map((n) => n.author_id),
        ...(events ?? []).map((e) => e.actor_id),
      ].filter(Boolean),
    ),
  ];
  const { data: names } = people.length
    ? await admin
        .from("profiles")
        .select("id, full_name, email")
        .in("id", people)
    : { data: [] };
  const nameOf = (pid: string | null) => {
    const p = (names ?? []).find((x) => x.id === pid);
    return p?.full_name || p?.email || "Someone";
  };

  const problems = submitProblems(r, tracks, files);
  const warnings = releaseWarnings(r, tracks);
  const dateWarning = ["delivered", "live"].includes(r.status)
    ? null
    : releaseDateWarning(r.release_date);
  const ready = files.filter((f) => f.status === "ready");
  const exportBytes = ready.reduce((n, f) => n + f.size_bytes, 0);
  const moves = ADMIN_MOVES[r.status];

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Link
          href="/admin/distro"
          className="text-sm text-leaf hover:underline"
        >
          ← Distribution queue
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold text-ink">
            {r.title || "Untitled release"}
          </h1>
          <StatusBadge status={r.status} />
        </div>
        <p className="text-sm text-bark">
          {r.artists.join(", ") || "No artist"} · Account: {owner.name}
          {owner.email && (
            <>
              {" "}
              (
              <a href={`mailto:${owner.email}`} className="text-leaf underline">
                {owner.email}
              </a>
              )
            </>
          )}
          {r.submitted_at &&
            ` · Submitted ${when.format(new Date(r.submitted_at))}`}
        </p>
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-md border border-edge px-4 py-3 text-sm"
        >
          {notice}
        </p>
      )}
      {dateWarning && (
        <p
          role="alert"
          className="rounded-md border border-red-700 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          ⚠ {dateWarning}
        </p>
      )}

      <section
        id="review"
        className="space-y-4 rounded-lg border border-edge p-4"
      >
        <h2 className="text-lg font-medium text-ink">Review</h2>
        {problems.length ? (
          <p className="text-sm text-bark">
            Not complete yet; it can&apos;t be approved until these are fixed:
          </p>
        ) : (
          <p className="text-sm text-leaf">
            Complete: every field, file and split checks out.
          </p>
        )}
        <Checklist
          problems={problems}
          warnings={warnings.filter((w) => w !== dateWarning)}
        />

        {r.status === "draft" && (
          <p className="text-sm text-bark">
            The artist hasn&apos;t submitted this yet.
          </p>
        )}
        {moves.length > 0 && (
          <div className="flex flex-wrap items-start gap-3">
            {moves
              .filter((m) => m !== "changes_requested")
              .map((m) => (
                <form key={m} action={setReleaseStatus}>
                  <input type="hidden" name="releaseId" value={r.id} />
                  <input type="hidden" name="to" value={m} />
                  <button
                    disabled={m === "approved" && problems.length > 0}
                    className="cursor-pointer rounded-md bg-forest px-4 py-2 text-sm font-medium text-white hover:bg-forest-deep disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {MOVE_LABEL[m]}
                  </button>
                </form>
              ))}
            {moves.includes("changes_requested") && (
              <details className="min-w-64 flex-1">
                <summary className="inline-block cursor-pointer rounded-md border border-amber-700 px-4 py-2 text-sm text-amber-900 hover:bg-amber-50">
                  Request changes…
                </summary>
                <form action={setReleaseStatus} className="mt-2 space-y-2">
                  <input type="hidden" name="releaseId" value={r.id} />
                  <input type="hidden" name="to" value="changes_requested" />
                  <textarea
                    name="note"
                    required
                    rows={4}
                    maxLength={5000}
                    placeholder="What needs changing? This is emailed to the artist and shown on their release page."
                    className="w-full rounded-md border border-edge bg-field px-3 py-2 text-sm"
                  />
                  <button className="cursor-pointer rounded-md bg-amber-700 px-4 py-2 text-sm font-medium text-white hover:bg-amber-800">
                    Send to the artist
                  </button>
                </form>
              </details>
            )}
          </div>
        )}
        {r.status === "changes_requested" && r.changes_note && (
          <p className="text-sm text-bark">
            <span className="font-medium text-ink">
              Waiting on the artist for:
            </span>{" "}
            {r.changes_note}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3 border-t border-edge pt-4">
          <a
            href={`/api/distro/releases/${r.id}/export`}
            className="rounded-md border border-leaf px-4 py-2 text-sm font-medium text-leaf hover:bg-moss"
          >
            Export for Symphonic (.zip)
          </a>
          <span className="text-xs text-bark">
            About {formatBytes(exportBytes)}: cover art, audio named by track
            number, metadata.csv, splits.csv and lyrics. Keep the page open
            while it downloads.
          </span>
        </div>
      </section>

      <ReleaseEditor
        bundle={b}
        editable
        back="/admin/distro"
        canDelete={!["delivered", "live"].includes(r.status)}
      />

      <section id="notes" className="space-y-3">
        <h2 className="text-lg font-medium text-ink">Internal notes</h2>
        <p className="text-sm text-bark">
          Only admins see these. The artist never does.
        </p>
        <form action={addDistroNote} className="space-y-2">
          <input type="hidden" name="releaseId" value={r.id} />
          <textarea
            name="body"
            required
            rows={3}
            maxLength={5000}
            className="w-full rounded-md border border-edge bg-field px-3 py-2 text-sm"
          />
          <button className="cursor-pointer rounded-md bg-forest px-4 py-2 text-sm font-medium text-white hover:bg-forest-deep">
            Add note
          </button>
        </form>
        {(notes ?? []).length > 0 && (
          <ul className="space-y-2">
            {(notes ?? []).map((n) => (
              <li
                key={n.id}
                className="rounded-md border border-edge p-3 text-sm"
              >
                <p className="text-xs text-bark">
                  {nameOf(n.author_id)} · {when.format(new Date(n.created_at))}
                </p>
                <p className="whitespace-pre-line text-ink">{n.body}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="history" className="space-y-3">
        <h2 className="text-lg font-medium text-ink">Activity</h2>
        {(events ?? []).length === 0 ? (
          <p className="text-sm text-bark">Nothing yet.</p>
        ) : (
          <ol className="space-y-1.5 border-l-2 border-edge/40 pl-4 text-sm">
            {(events ?? []).map((e) => (
              <li key={e.id}>
                <span
                  className={
                    e.kind === "status" ? "font-medium text-ink" : "text-ink/85"
                  }
                >
                  {e.detail}
                </span>
                <span className="text-xs text-bark">
                  {" "}
                  · {e.actor_id ? nameOf(e.actor_id) : "System"} ·{" "}
                  {when.format(new Date(e.created_at))}
                </span>
              </li>
            ))}
          </ol>
        )}
        <p className="text-xs text-bark">
          Status now: {STATUS_LABEL[r.status]}. Created{" "}
          {when.format(new Date(r.created_at))}.
        </p>
      </section>
    </div>
  );
}

export default function Page(props: PageProps<"/admin/distro/[id]">) {
  return (
    <Suspense fallback={<PageLoader />}>
      <Review {...props} />
    </Suspense>
  );
}
