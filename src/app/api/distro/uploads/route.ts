import { type NextRequest } from "next/server";
import { z } from "zod";
import { makeRoomFor } from "@/lib/deliveries";
import {
  partCount,
  partSizeFor,
  STORAGE_CAP_BYTES,
  storedName,
} from "@/lib/delivery-rules";
import { loadReleaseRow } from "@/lib/distro/access";
import { MAX_ARTWORK_BYTES, MAX_AUDIO_BYTES } from "@/lib/distro/file-check";
import { canEdit } from "@/lib/distro/rules";
import { distroViewer } from "@/lib/distro/server";
import { caller, json, notFound, refuse } from "@/lib/file-access";
import { abortMultipartUpload, createMultipartUpload } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/server";

const Body = z.object({
  releaseId: z.uuid(),
  trackId: z.uuid().optional(),
  kind: z.enum(["audio", "artwork"]),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().max(200).optional(),
  size: z.number().int().positive(),
});

const EXTENSIONS = { audio: /\.(wav|flac)$/i, artwork: /\.(jpe?g|png)$/i };

/**
 * POST /api/distro/uploads — starts an upload of a track's audio or the
 * cover art straight to R2 under distro/. The file is checked when it
 * finishes (see complete).
 */
export async function POST(request: NextRequest) {
  const who = await caller(request, { mutating: true });
  if (who instanceof Response) return who;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "invalid" }, 400);
  const { releaseId, trackId, kind, fileName, size } = parsed.data;

  const release = await loadReleaseRow(releaseId);
  const viewer = distroViewer(who.user);
  if (
    !release ||
    !(viewer.admin || (viewer.distro && release.owner_id === viewer.id))
  )
    return notFound();
  if (!canEdit(viewer, release))
    return refuse(
      request,
      "not_allowed",
      403,
      `release ${release.id} is ${release.status}`,
    );
  if (!EXTENSIONS[kind].test(fileName))
    return json(
      { error: kind === "audio" ? "audio_type" : "artwork_type" },
      415,
    );
  if (size > (kind === "audio" ? MAX_AUDIO_BYTES : MAX_ARTWORK_BYTES))
    return json({ error: "too_large" }, 413);

  const admin = createAdminClient();
  if (kind === "audio") {
    const { data: track } = await admin
      .from("distro_tracks")
      .select("id")
      .eq("id", trackId ?? "")
      .eq("release_id", release.id)
      .maybeSingle();
    if (!track) return json({ error: "invalid" }, 400);
  }
  if (!(await makeRoomFor(admin, size)))
    return json({ error: "storage_full" }, 507);

  const contentType =
    parsed.data.contentType ||
    (
      { wav: "audio/wav", flac: "audio/flac", png: "image/png" } as Record<
        string,
        string
      >
    )[fileName.split(".").pop()!.toLowerCase()] ||
    "image/jpeg";
  const key = `distro/${release.id}/${kind}/${crypto.randomUUID()}/${storedName(fileName)}`;
  const uploadId = await createMultipartUpload(key, contentType);
  const { data: file, error } = await admin.rpc("reserve_distro_file", {
    p_release: release.id,
    p_track: kind === "audio" ? trackId : null,
    p_kind: kind,
    p_key: key,
    p_file_name: fileName,
    p_content_type: contentType,
    p_size: size,
    p_upload_id: uploadId,
    p_uploaded_by: who.user.id,
    p_cap_bytes: STORAGE_CAP_BYTES,
  });
  if (error) {
    await abortMultipartUpload(key, uploadId).catch(() => undefined);
    if (error.message === "storage_full")
      return json({ error: "storage_full" }, 507);
    console.error("[distro] reserve failed", error);
    return json({ error: "error" }, 500);
  }
  const partSize = partSizeFor(size);
  return json({
    fileId: (file as { id: string }).id,
    partSize,
    partCount: partCount(size, partSize),
  });
}
