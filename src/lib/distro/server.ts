import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SessionUser } from "../auth";
import { sendEmail } from "../email/send";
import { studioEmail } from "../email/templates";
import { serverEnv } from "../env";
import { abortMultipartUpload, deleteObject } from "../r2";
import { notifyDistro } from "../team-alerts";
import {
  STATUS_LABEL,
  TYPE_LABEL,
  type DistroFile,
  type DistroViewer,
  type Release,
  type Track,
} from "./rules";

export const distroViewer = (u: SessionUser): DistroViewer => ({
  id: u.id,
  admin: u.role === "admin",
  distro: u.distroAccess,
});

export interface Owner {
  id: string;
  name: string;
  email: string | null;
}

export interface ReleaseBundle {
  release: Release;
  tracks: Track[];
  /** Ready files, plus uploads still in progress. Removed ones are left out. */
  files: DistroFile[];
  owner: Owner;
}

export async function loadRelease(
  admin: SupabaseClient,
  id: string,
): Promise<ReleaseBundle | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data: release } = await admin
    .from("distro_releases")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!release) return null;
  const [tracks, files, owner] = await Promise.all([
    admin
      .from("distro_tracks")
      .select("*")
      .eq("release_id", id)
      .order("position"),
    admin
      .from("distro_files")
      .select("*")
      .eq("release_id", id)
      .neq("status", "removed")
      .order("created_at"),
    admin
      .from("profiles")
      .select("id, full_name, email")
      .eq("id", release.owner_id)
      .maybeSingle(),
  ]);
  return {
    release: release as Release,
    tracks: (tracks.data ?? []) as Track[],
    files: (files.data ?? []) as DistroFile[],
    owner: {
      id: release.owner_id,
      name: owner.data?.full_name || owner.data?.email || "Artist",
      email: owner.data?.email ?? null,
    },
  };
}

/** Adds a line to the release's activity history. */
export async function logEvent(
  admin: SupabaseClient,
  releaseId: string,
  actorId: string | null,
  kind: string,
  detail = "",
) {
  const { error } = await admin
    .from("distro_events")
    .insert({ release_id: releaseId, actor_id: actorId, kind, detail });
  if (error) console.error("[distro] could not log event", error);
}

/** Deletes a file from R2 and marks it removed (or drops an unfinished upload). */
export async function removeDistroFile(
  admin: SupabaseClient,
  f: Pick<DistroFile, "id" | "r2_key" | "status" | "upload_id">,
) {
  if (f.status === "uploading" && f.upload_id) {
    await abortMultipartUpload(f.r2_key, f.upload_id).catch(() => undefined);
    await admin.from("distro_files").delete().eq("id", f.id);
    return;
  }
  await deleteObject(f.r2_key);
  await admin
    .from("distro_files")
    .update({
      status: "removed",
      removed_at: new Date().toISOString(),
      upload_id: null,
    })
    .eq("id", f.id);
}

/** Every file of a release (or one track) in R2, deleted. Used before deleting rows. */
export async function removeAllFiles(
  admin: SupabaseClient,
  filter: { release_id: string } | { track_id: string },
) {
  const [col, val] = Object.entries(filter)[0];
  const { data } = await admin
    .from("distro_files")
    .select("id, r2_key, status, upload_id")
    .eq(col, val)
    .neq("status", "removed");
  for (const f of (data ?? []) as DistroFile[])
    await removeDistroFile(admin, f);
}

const releaseName = (r: Release) =>
  `${r.title || "Untitled"}${r.artists.length ? ` by ${r.artists.join(", ")}` : ""}`;

const appUrl = (path: string) =>
  `${serverEnv.appUrl.replace(/\/$/, "")}${path}`;

function releaseRows(r: Release, tracks: number): [string, string][] {
  return [
    ["Release", r.title || "Untitled"],
    ["Artist", r.artists.join(", ") || "Not set"],
    [
      "Type",
      `${TYPE_LABEL[r.release_type]}, ${tracks} track${tracks === 1 ? "" : "s"}`,
    ],
    ["Release date", r.release_date ?? "Not set"],
    ["Status", STATUS_LABEL[r.status]],
  ];
}

async function adminEmails(admin: SupabaseClient): Promise<string[]> {
  const { data } = await admin
    .from("profiles")
    .select("email")
    .eq("role", "admin")
    .eq("is_active", true);
  return (data ?? [])
    .map((p) => p.email as string | null)
    .filter(Boolean) as string[];
}

/** Runs each notice; one failing doesn't stop the rest. */
async function all(tasks: Promise<unknown>[]) {
  for (const r of await Promise.allSettled(tasks))
    if (r.status === "rejected")
      console.error("[distro] notice failed", r.reason);
}

/** The artist submitted (or resubmitted): tell the team, confirm to the artist. */
export async function noticeSubmitted(admin: SupabaseClient, b: ReleaseBundle) {
  const r = b.release;
  const adminLink = appUrl(`/admin/distro/${r.id}`);
  const stamp = r.submitted_at ?? new Date().toISOString();
  const team = await adminEmails(admin);
  await all([
    notifyDistro({
      tone: "blue",
      title: `Release submitted: ${releaseName(r)}`,
      lines: [
        `**Artist account:** ${b.owner.name}${b.owner.email ? ` (${b.owner.email})` : ""}`,
        `**Type:** ${TYPE_LABEL[r.release_type]}, ${b.tracks.length} track${b.tracks.length === 1 ? "" : "s"}`,
        `**Release date:** ${r.release_date ?? "not set"}`,
        `Review it: ${adminLink}`,
      ],
      link: adminLink,
    }),
    ...team.map((to) =>
      sendEmail(
        to,
        studioEmail(`Release submitted: ${releaseName(r)}`, "team", {
          lines: [
            `${b.owner.name} submitted a release for distribution. It's waiting for review.`,
          ],
          rows: releaseRows(r, b.tracks.length),
          button: { label: "Review the release", url: adminLink },
        }),
        `distro-submitted-admin:${r.id}:${stamp}:${to}`,
      ),
    ),
    ...(b.owner.email
      ? [
          sendEmail(
            b.owner.email,
            studioEmail(
              `We got your release: ${r.title || "Untitled"}`,
              b.owner.name.split(/\s+/)[0],
              {
                lines: [
                  "Thanks, your release is in. We'll check the details and files and let you know when it's approved, or if anything needs changing.",
                ],
                rows: releaseRows(r, b.tracks.length),
                button: {
                  label: "View your release",
                  url: appUrl(`/distro/${r.id}`),
                },
              },
            ),
            `distro-submitted:${r.id}:${stamp}`,
          ),
        ]
      : []),
  ]);
}

/** Status changes an admin made: email the artist; approvals also go to Discord. */
export async function noticeStatus(b: ReleaseBundle, by: string, note = "") {
  const r = b.release;
  const first = b.owner.name.split(/\s+/)[0];
  const link = appUrl(`/distro/${r.id}`);
  const stamp = r.updated_at;
  const tasks: Promise<unknown>[] = [];
  const email = (subject: string, lines: string[]) =>
    b.owner.email
      ? tasks.push(
          sendEmail(
            b.owner.email,
            studioEmail(subject, first, {
              lines,
              rows: releaseRows(r, b.tracks.length),
              button: { label: "View your release", url: link },
            }),
            `distro-${r.status}:${r.id}:${stamp}`,
          ),
        )
      : 0;

  if (r.status === "approved") {
    email(`Approved: ${r.title}`, [
      "Good news: your release is approved. We'll deliver it to stores through Symphonic and let you know when it's on its way.",
    ]);
    tasks.push(
      notifyDistro({
        tone: "green",
        title: `Release approved: ${releaseName(r)}`,
        lines: [
          `**Approved by:** ${by}`,
          `**Release date:** ${r.release_date ?? "not set"}`,
          "Next: export it for Symphonic and deliver it.",
        ],
        link: appUrl(`/admin/distro/${r.id}`),
      }),
    );
  } else if (r.status === "changes_requested") {
    email(`Changes needed: ${r.title || "your release"}`, [
      "We looked at your release and a few things need changing before it can go out:",
      note || "See the release page for details.",
      "Make the changes, then submit it again.",
    ]);
  } else if (r.status === "delivered") {
    email(`Delivered to stores: ${r.title}`, [
      "Your release has been delivered to Symphonic for distribution. Stores usually take a few days to process it; it goes live on your release date.",
    ]);
  } else if (r.status === "live") {
    email(`Your release is live: ${r.title}`, [
      "Your release is live in stores. Congratulations!",
    ]);
  }
  await all(tasks);
}
