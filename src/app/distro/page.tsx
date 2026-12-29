import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageLoader } from "@/components/spinning-logo";
import { getSessionUser } from "@/lib/auth";
import { TYPE_LABEL, type Release } from "@/lib/distro/rules";
import { createAdminClient } from "@/lib/supabase/server";
import { createRelease } from "./actions";
import { DISTRO_NOTICES } from "./release-editor";
import { StatusBadge } from "./status-badge";

export const metadata: Metadata = {
  title: "Distribution",
  robots: { index: false },
};

/** The artist's releases. Only accounts an admin has given distro access. */
async function Distro({ searchParams }: PageProps<"/distro">) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/distro");
  const notice = DISTRO_NOTICES[String((await searchParams).notice ?? "")];
  if (!user.distroAccess) {
    return (
      <div className="max-w-xl space-y-3">
        <h1 className="text-2xl font-semibold text-ink">Distribution</h1>
        <p className="text-bark">
          Your account doesn&apos;t have distribution access yet. If you&apos;d
          like the studio to distribute your music, ask us at{" "}
          <a
            href="mailto:info@madebystress.com"
            className="text-leaf underline"
          >
            info@madebystress.com
          </a>
          .
        </p>
      </div>
    );
  }
  const { data } = await createAdminClient()
    .from("distro_releases")
    .select("*")
    .eq("owner_id", user.id)
    .order("created_at", { ascending: false });
  const releases = (data ?? []) as Release[];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-ink">Distribution</h1>
          <p className="text-sm text-bark">
            Send your music to Spotify, Apple Music and other stores through the
            studio (distributed by Symphonic).
          </p>
        </div>
        <form action={createRelease}>
          <button className="cursor-pointer rounded-md bg-forest px-4 py-2 text-sm font-medium text-white hover:bg-forest-deep">
            New release
          </button>
        </form>
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-md border border-edge px-4 py-3 text-sm"
        >
          {notice}
        </p>
      )}
      {releases.length === 0 ? (
        <p className="text-sm text-bark">
          No releases yet. Start one with <strong>New release</strong>: you can
          save it as a draft and come back any time.
        </p>
      ) : (
        <ul className="divide-y divide-edge rounded-lg border border-edge">
          {releases.map((r) => (
            <li key={r.id}>
              <Link
                href={`/distro/${r.id}`}
                className="flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-moss/40"
              >
                <span>
                  <span className="block font-medium text-ink">
                    {r.title || "Untitled release"}
                  </span>
                  <span className="text-sm text-bark">
                    {[
                      r.artists.join(", "),
                      TYPE_LABEL[r.release_type],
                      r.release_date && `out ${r.release_date}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <StatusBadge status={r.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function DistroPage(props: PageProps<"/distro">) {
  return (
    <Suspense fallback={<PageLoader />}>
      <Distro {...props} />
    </Suspense>
  );
}
