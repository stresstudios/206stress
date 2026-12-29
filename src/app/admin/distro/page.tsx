import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageLoader } from "@/components/spinning-logo";
import { StatusBadge } from "@/app/distro/status-badge";
import { DISTRO_NOTICES } from "@/app/distro/release-editor";
import { getSessionUser } from "@/lib/auth";
import {
  daysUntil,
  LEAD_DAYS,
  STATUS_LABEL,
  STATUSES,
  TYPE_LABEL,
  type Release,
} from "@/lib/distro/rules";
import { createAdminClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Distribution",
  robots: { index: false },
};

const dateFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  month: "short",
  day: "numeric",
});

/** Every release, filterable by status, searchable, oldest submission first in review. */
async function Queue({ searchParams }: PageProps<"/admin/distro">) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/admin/distro");
  if (user.role !== "admin") redirect("/admin");
  const params = await searchParams;
  const status = String(params.status ?? "submitted");
  const q = String(params.q ?? "")
    .trim()
    .toLowerCase();
  const soon = params.soon === "1";
  const notice = DISTRO_NOTICES[String(params.notice ?? "")];

  const admin = createAdminClient();
  const [{ data: releaseRows }, { data: trackRows }] = await Promise.all([
    admin
      .from("distro_releases")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(1000),
    admin.from("distro_tracks").select("release_id"),
  ]);
  const all = (releaseRows ?? []) as Release[];
  const ownerIds = [...new Set(all.map((r) => r.owner_id))];
  const { data: owners } = ownerIds.length
    ? await admin
        .from("profiles")
        .select("id, full_name, email")
        .in("id", ownerIds)
    : { data: [] };
  const ownerOf = new Map((owners ?? []).map((o) => [o.id, o]));
  const trackCount = new Map<string, number>();
  for (const t of trackRows ?? [])
    trackCount.set(t.release_id, (trackCount.get(t.release_id) ?? 0) + 1);
  const counts = new Map<string, number>();
  for (const r of all) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);

  const rows = all
    .filter((r) => status === "all" || r.status === status)
    .filter((r) => {
      if (!q) return true;
      const o = ownerOf.get(r.owner_id);
      return [r.title, r.label, r.upc, ...r.artists, o?.full_name, o?.email]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    })
    .filter(
      (r) =>
        !soon ||
        (r.release_date &&
          daysUntil(r.release_date) < LEAD_DAYS &&
          !["delivered", "live"].includes(r.status)),
    )
    .sort((a, b) =>
      // The review queue is first come, first served.
      status === "submitted"
        ? Date.parse(a.submitted_at ?? a.updated_at) -
          Date.parse(b.submitted_at ?? b.updated_at)
        : 0,
    );

  const link = (patch: Record<string, string | null>) => {
    const sp = new URLSearchParams();
    const merged = { status, q: q || null, soon: soon ? "1" : null, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) sp.set(k, v);
    return `/admin/distro?${sp}`;
  };
  const tab = (s: string, label: string, n?: number) => (
    <Link
      key={s}
      href={link({ status: s })}
      aria-current={status === s ? "page" : undefined}
      className={`rounded-md px-2.5 py-1 ${status === s ? "bg-forest font-medium text-white" : "text-bark hover:bg-moss hover:text-ink"}`}
    >
      {label}
      {n ? ` (${n})` : ""}
    </Link>
  );

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <Link href="/admin" className="text-sm text-leaf hover:underline">
          ← Admin
        </Link>
        <h1 className="text-2xl font-semibold text-ink">Distribution</h1>
        <p className="text-sm text-bark">
          Releases from artists with distro access. Review them, request changes
          or approve, then export for Symphonic. Give an artist access on the{" "}
          <Link href="/admin/users" className="text-leaf underline">
            Users
          </Link>{" "}
          page.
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
      <nav
        aria-label="Filter by status"
        className="flex flex-wrap gap-1 text-sm"
      >
        {STATUSES.map((s) => tab(s, STATUS_LABEL[s], counts.get(s)))}
        {tab("all", "All", all.length)}
      </nav>
      <form
        action="/admin/distro"
        className="flex flex-wrap items-center gap-2"
      >
        <input type="hidden" name="status" value={status} />
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search title, artist, label, UPC or account"
          className="min-w-0 flex-1 rounded-md border border-edge bg-field px-3 py-2 text-sm"
        />
        <label className="flex items-center gap-2 text-sm text-bark">
          <input
            type="checkbox"
            name="soon"
            value="1"
            defaultChecked={soon}
            className="h-4 w-4 accent-forest"
          />
          Release date under {LEAD_DAYS} days
        </label>
        <button className="cursor-pointer rounded-md bg-forest px-4 py-2 text-sm font-medium text-white hover:bg-forest-deep">
          Filter
        </button>
      </form>

      {rows.length === 0 ? (
        <p className="text-sm text-bark">Nothing here.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-edge">
          <table className="w-full text-left text-sm">
            <thead className="text-bark">
              <tr>
                <th className="px-4 py-2 font-medium">Release</th>
                <th className="px-4 py-2 font-medium">Account</th>
                <th className="px-4 py-2 font-medium">Release date</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {rows.map((r) => {
                const o = ownerOf.get(r.owner_id);
                const d = r.release_date ? daysUntil(r.release_date) : null;
                const late =
                  d !== null &&
                  d < LEAD_DAYS &&
                  !["delivered", "live"].includes(r.status);
                const n = trackCount.get(r.id) ?? 0;
                return (
                  <tr key={r.id} className="hover:bg-moss/30">
                    <td className="px-4 py-2">
                      <Link
                        href={`/admin/distro/${r.id}`}
                        className="font-medium text-ink hover:underline"
                      >
                        {r.title || "Untitled"}
                      </Link>
                      <div className="text-bark">
                        {r.artists.join(", ") || "No artist"} ·{" "}
                        {TYPE_LABEL[r.release_type]}, {n} track
                        {n === 1 ? "" : "s"}
                      </div>
                    </td>
                    <td className="px-4 py-2">
                      {o?.full_name || o?.email || "—"}
                    </td>
                    <td
                      className={`px-4 py-2 whitespace-nowrap ${late ? "font-medium text-red-700" : ""}`}
                    >
                      {r.release_date ?? "—"}
                      {late && (
                        <div className="text-xs">
                          ⚠{" "}
                          {d! < 0
                            ? "passed"
                            : d === 0
                              ? "today"
                              : `${d} day${d === 1 ? "" : "s"} away`}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap text-bark">
                      {dateFmt.format(new Date(r.updated_at))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function Page(props: PageProps<"/admin/distro">) {
  return (
    <Suspense fallback={<PageLoader />}>
      <Queue {...props} />
    </Suspense>
  );
}
