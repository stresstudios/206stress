import { type NextRequest } from "next/server";
import { partCount, partSizeFor } from "@/lib/delivery-rules";
import { loadReleaseRow, ownDistroUpload } from "@/lib/distro/access";
import { canEdit } from "@/lib/distro/rules";
import { checkFile, describeMeta, HEAD_BYTES } from "@/lib/distro/file-check";
import { distroViewer, logEvent, removeDistroFile } from "@/lib/distro/server";
import { caller, json, notFound } from "@/lib/file-access";
import {
  completeMultipartUpload,
  deleteObject,
  listParts,
  readObjectStart,
} from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * POST /api/distro/uploads/:id/complete — joins the parts, then checks the
 * stored file itself (not what the browser said about it): WAV or FLAC at
 * 16/24-bit and 44.1 kHz or more, or 3000 × 3000 RGB cover art. A file
 * that fails is deleted and the reason sent back. A file that passes
 * replaces the track's (or release's) previous one.
 */
export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const who = await caller(request, { mutating: true });
  if (who instanceof Response) return who;
  const file = await ownDistroUpload((await ctx.params).id, who.user);
  if (!file) return notFound();

  const count = partCount(file.size_bytes, partSizeFor(file.size_bytes));
  const parts = await listParts(file.r2_key, file.upload_id!);
  const complete =
    parts.length === count &&
    parts.every((p, i) => p.partNumber === i + 1) &&
    parts.reduce((n, p) => n + p.size, 0) === file.size_bytes;
  if (!complete)
    return json(
      { error: "incomplete", done: parts.map((p) => p.partNumber) },
      409,
    );

  const admin = createAdminClient();
  // The release may have been submitted while this was uploading.
  const release = await loadReleaseRow(file.release_id);
  if (!release || !canEdit(distroViewer(who.user), release)) {
    await removeDistroFile(admin, file);
    return json({ error: "not_allowed" }, 403);
  }
  await completeMultipartUpload(file.r2_key, file.upload_id!, parts);

  const result = checkFile(
    file.kind,
    await readObjectStart(file.r2_key, HEAD_BYTES),
  );
  if (!result.ok) {
    await deleteObject(file.r2_key);
    await admin
      .from("distro_files")
      .update({
        status: "removed",
        removed_at: new Date().toISOString(),
        upload_id: null,
        meta: { rejected: result.error },
      })
      .eq("id", file.id);
    return json({ error: "bad_file", detail: result.error }, 422);
  }

  const { error } = await admin
    .from("distro_files")
    .update({
      status: "ready",
      completed_at: new Date().toISOString(),
      upload_id: null,
      meta: result.info,
    })
    .eq("id", file.id)
    .eq("status", "uploading");
  if (error) {
    console.error("[distro] could not mark upload finished", error);
    return json({ error: "error" }, 500);
  }

  // The new file replaces the previous one for the same slot.
  let older = admin
    .from("distro_files")
    .select("id, r2_key, status, upload_id")
    .eq("release_id", file.release_id)
    .eq("kind", file.kind)
    .eq("status", "ready")
    .neq("id", file.id);
  older = file.track_id ? older.eq("track_id", file.track_id) : older;
  for (const f of (await older).data ?? [])
    await removeDistroFile(admin, f as never);

  let what = "cover art";
  if (file.track_id) {
    const { data: t } = await admin
      .from("distro_tracks")
      .select("position, title")
      .eq("id", file.track_id)
      .maybeSingle();
    what = `audio for track ${t?.position ?? "?"}${t?.title ? ` (${t.title})` : ""}`;
  }
  await logEvent(
    admin,
    file.release_id,
    who.user.id,
    "upload",
    `Uploaded ${what}: ${file.file_name}, ${describeMeta(result.info as never)}`,
  );
  return json({ ok: true, meta: result.info });
}
