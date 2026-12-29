import { type NextRequest } from "next/server";
import { z } from "zod";
import { makeRoomFor } from "@/lib/deliveries";
import {
  canUpload,
  maxUploadBytes,
  partCount,
  partSizeFor,
  storedName,
} from "@/lib/delivery-rules";
import { caller, json, loadBooking, notFound, refuse } from "@/lib/file-access";
import { abortMultipartUpload, createMultipartUpload } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/server";
import { STORAGE_CAP_BYTES } from "@/lib/delivery-rules";

const Body = z.object({
  bookingId: z.uuid(),
  kind: z.enum(["preview", "final", "client"]),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().max(200).optional(),
  size: z.number().int().positive(),
});

/**
 * POST /api/files/uploads — starts a multipart upload straight to R2.
 * Staff upload previews and finals; a client uploads stems and references
 * to their own booking. Returns the file id and how to split the file.
 */
export async function POST(request: NextRequest) {
  const who = await caller(request, { mutating: true });
  if (who instanceof Response) return who;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "invalid" }, 400);
  const { bookingId, kind, fileName, size } = parsed.data;
  const contentType = parsed.data.contentType || "application/octet-stream";

  const booking = await loadBooking(bookingId);
  if (!booking || (!who.viewer.staff && booking.customer_id !== who.user.id))
    return notFound();
  if (!canUpload(who.viewer, booking, kind))
    return refuse(
      request,
      "not_allowed",
      403,
      `booking ${booking.id} is ${booking.status}, staff=${who.viewer.staff}, kind=${kind}`,
    );
  if (size > maxUploadBytes(who.viewer))
    return json({ error: "too_large", max: maxUploadBytes(who.viewer) }, 413);

  const admin = createAdminClient();
  if (!(await makeRoomFor(admin, size)))
    return json({ error: "storage_full" }, 507);

  const key = `bookings/${booking.id}/${kind}/${crypto.randomUUID()}/${storedName(fileName)}`;
  const uploadId = await createMultipartUpload(key, contentType);
  const { data: file, error } = await admin.rpc("reserve_booking_file", {
    p_booking: booking.id,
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
    console.error("[files] reserve failed", error);
    return json({ error: "error" }, 500);
  }
  const partSize = partSizeFor(size);
  return json({
    fileId: (file as { id: string }).id,
    partSize,
    partCount: partCount(size, partSize),
  });
}
