import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageLoader } from "@/components/spinning-logo";
import { getSessionUser } from "@/lib/auth";
import {
  canEdit,
  canView,
  releaseWarnings,
  submitProblems,
} from "@/lib/distro/rules";
import { distroViewer, loadRelease } from "@/lib/distro/server";
import { createAdminClient } from "@/lib/supabase/server";
import { submitRelease } from "../actions";
import { Checklist, DISTRO_NOTICES, ReleaseEditor } from "../release-editor";
import { StatusBadge } from "../status-badge";

export const metadata: Metadata = {
  title: "Release",
  robots: { index: false },
};

const STATUS_HELP: Record<string, string> = {
  draft:
    "Fill everything in, then submit it for review. Your changes are saved as you go.",
  submitted:
    "Submitted. We're reviewing it, and it's locked until we're done. We'll email you.",
  changes_requested:
    "We asked for some changes (below). Make them, then submit again.",
  approved: "Approved! We'll deliver it to stores through Symphonic.",
  delivered:
    "Delivered to Symphonic. Stores usually take a few days; it goes live on your release date.",
  live: "Live in stores.",
};

async function ReleasePage({
  params,
  searchParams,
}: PageProps<"/distro/[id]">) {
  const user = await getSessionUser();
  const { id } = await params;
  if (!user) redirect(`/login?next=/distro/${id}`);
  const b = await loadRelease(createAdminClient(), id);
  const viewer = distroViewer(user);
  // The owner, while they still have distro access. Admins use /admin/distro.
  if (!b || b.release.owner_id !== user.id || !canView(viewer, b.release))
    notFound();
  const { release: r, tracks, files } = b;
  const notice = DISTRO_NOTICES[String((await searchParams).notice ?? "")];
  const editable = canEdit({ ...viewer, admin: false }, r);
  const problems = submitProblems(r, tracks, files);
  const warnings = releaseWarnings(r, tracks);

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Link href="/distro" className="text-sm text-leaf hover:underline">
          ← All releases
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold text-ink">
            {r.title || "Untitled release"}
          </h1>
          <StatusBadge status={r.status} />
        </div>
        <p className="text-sm text-bark">{STATUS_HELP[r.status]}</p>
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-md border border-edge px-4 py-3 text-sm"
        >
          {notice}
        </p>
      )}
      {r.status === "changes_requested" && r.changes_note && (
        <div className="space-y-1 rounded-lg border border-amber-600 bg-amber-50 p-4 text-sm">
          <p className="font-medium text-amber-900">Changes we need</p>
          <p className="whitespace-pre-line text-ink">{r.changes_note}</p>
        </div>
      )}

      <ReleaseEditor
        bundle={b}
        editable={editable}
        back="/distro"
        canDelete={r.status === "draft"}
      />

      {editable && (
        <section
          id="submit"
          className="space-y-3 rounded-lg border border-edge p-4"
        >
          <h2 className="text-lg font-medium text-ink">Submit</h2>
          {problems.length ? (
            <p className="text-sm text-bark">Before you can submit:</p>
          ) : (
            <p className="text-sm text-leaf">
              Everything&apos;s in. Submit it for review when you&apos;re ready.
            </p>
          )}
          <Checklist problems={problems} warnings={warnings} />
          <form action={submitRelease}>
            <input type="hidden" name="releaseId" value={r.id} />
            <button
              disabled={problems.length > 0}
              className="cursor-pointer rounded-md bg-forest px-5 py-2.5 text-sm font-medium text-white hover:bg-forest-deep disabled:cursor-not-allowed disabled:opacity-50"
            >
              {r.status === "changes_requested"
                ? "Submit again"
                : "Submit for review"}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}

export default function Page(props: PageProps<"/distro/[id]">) {
  return (
    <Suspense fallback={<PageLoader />}>
      <ReleasePage {...props} />
    </Suspense>
  );
}
