import { after, type NextRequest } from "next/server";
import { loadBookingDetail } from "@/lib/bookings";
import { notifyIfFilesReady } from "@/lib/deliveries";
import { partCount, partSizeFor } from "@/lib/delivery-rules";
import { caller, json, notFound, ownUpload } from "@/lib/file-access";
import { completeMultipartUpload, listParts } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/server";
import { notifyClientUpload } from "@/lib/team-alerts";

/**
 * POST /api/files/uploads/:id/complete — joins the uploaded parts into the
 * finished file. The parts are read back from R2, not taken from the
 * browser, and must add up to the size that was reserved.
 */
export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const who = await caller(request, { mutating: true });
  if (who instanceof Response) return who;
  const file = await ownUpload((await ctx.params).id, who.user);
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

  await completeMultipartUpload(file.r2_key, file.upload_id!, parts);
  const admin = createAdminClient();
  const { error } = await admin
    .from("booking_files")
    .update({
      status: "ready",
      completed_at: new Date().toISOString(),
      upload_id: null,
    })
    .eq("id", file.id)
    .eq("status", "uploading");
  if (error) {
    console.error("[files] could not mark upload finished", error);
    return json({ error: "error" }, 500);
  }

  after(async () => {
    try {
      if (file.kind === "final")
        await notifyIfFilesReady(admin, file.booking_id);
      if (file.kind === "client") {
        const detail = await loadBookingDetail(admin, file.booking_id);
        if (detail)
          await notifyClientUpload(detail, file.file_name, file.size_bytes);
      }
    } catch (err) {
      console.error("[files] after-upload notice failed", err);
    }
  });
  return json({ ok: true });
}
