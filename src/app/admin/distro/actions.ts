"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import {
  ADMIN_MOVES,
  STATUS_LABEL,
  STATUSES,
  submitProblems,
  type Release,
  type ReleaseStatus,
} from "@/lib/distro/rules";
import { loadRelease, logEvent, noticeStatus } from "@/lib/distro/server";
import { createAdminClient } from "@/lib/supabase/server";

const back = (id: string, notice: string, hash = ""): never => {
  revalidatePath(`/admin/distro/${id}`);
  revalidatePath("/admin/distro");
  revalidatePath(`/distro/${id}`);
  redirect(`/admin/distro/${id}?notice=${notice}${hash ? `#${hash}` : ""}`);
};

const StatusInput = z.object({
  releaseId: z.uuid(),
  to: z.enum(STATUSES),
  note: z.string().trim().max(5000),
});

const STAMP: Partial<Record<ReleaseStatus, keyof Release>> = {
  approved: "approved_at",
  delivered: "delivered_at",
  live: "live_at",
};

/** Admin review: approve, request changes, mark delivered or live. Emails the artist. */
export async function setReleaseStatus(fd: FormData) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") redirect("/admin");
  const parsed = StatusInput.safeParse({
    releaseId: fd.get("releaseId"),
    to: fd.get("to"),
    note: fd.get("note") ?? "",
  });
  if (!parsed.success) redirect("/admin/distro");
  const { releaseId: id, to, note } = parsed.data;
  const admin = createAdminClient();
  const b = await loadRelease(admin, id);
  if (!b) redirect("/admin/distro");
  const from = b.release.status;
  if (!ADMIN_MOVES[from].includes(to)) back(id, "error");
  if (to === "approved" && submitProblems(b.release, b.tracks, b.files).length)
    back(id, "not_ready", "review");
  if (to === "changes_requested" && !note) back(id, "need_note", "review");

  const patch: Record<string, unknown> = { status: to };
  const stamp = STAMP[to];
  if (stamp) patch[stamp] = new Date().toISOString();
  if (to === "changes_requested") patch.changes_note = note;
  const { data: updated } = await admin
    .from("distro_releases")
    .update(patch)
    .eq("id", id)
    .eq("status", from)
    .select("*")
    .maybeSingle();
  if (!updated) back(id, "error");
  await logEvent(
    admin,
    id,
    user.id,
    "status",
    `${STATUS_LABEL[from]} → ${STATUS_LABEL[to]}${note ? `: ${note}` : ""}`,
  );
  const by = user.fullName || user.email || "an admin";
  after(() => noticeStatus({ ...b, release: updated as Release }, by, note));
  back(id, to);
}

const NoteInput = z.object({
  releaseId: z.uuid(),
  body: z.string().trim().min(1).max(5000),
});

/** An internal note on a release. Only admins ever see these. */
export async function addDistroNote(fd: FormData) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") redirect("/admin");
  const parsed = NoteInput.safeParse({
    releaseId: fd.get("releaseId"),
    body: fd.get("body"),
  });
  if (!parsed.success)
    redirect(`/admin/distro/${String(fd.get("releaseId"))}#notes`);
  await createAdminClient().from("distro_notes").insert({
    release_id: parsed.data.releaseId,
    author_id: user.id,
    body: parsed.data.body,
  });
  back(parsed.data.releaseId, "note_added", "notes");
}
