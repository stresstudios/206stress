"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { getSessionUser, isStaff } from "@/lib/auth";
import { notifyIfFilesReady, removeFile } from "@/lib/deliveries";
import { createAdminClient } from "@/lib/supabase/server";
import { loadBookingDetail } from "@/lib/bookings";
import { notifyClientLink } from "@/lib/team-alerts";
import type { Booking, BookingFile, BookingLink } from "@/lib/types";

/** Where to go back to: a path on this site only. */
function backTo(formData: FormData, notice: string): never {
  const raw = String(formData.get("returnTo") ?? "/dashboard");
  const path = /^\/(?!\/)[\w/.-]*$/.test(raw) ? raw : "/dashboard";
  revalidatePath(path);
  redirect(`${path}?notice=${notice}#files`);
}

/**
 * Deletes a delivery file from storage. Staff can delete any file; a client
 * only the stems and references they uploaded themselves.
 */
export async function deleteFile(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  if (!user) throw new Error("Forbidden");
  const id = z.uuid().safeParse(formData.get("fileId"));
  if (!id.success) backTo(formData, "error");

  const admin = createAdminClient();
  const { data } = await admin
    .from("booking_files")
    .select("*")
    .eq("id", id.data)
    .maybeSingle();
  const file = data as BookingFile | null;
  const mayDelete =
    !!file &&
    file.status !== "removed" &&
    (isStaff(user) || (file.kind === "client" && file.uploaded_by === user.id));
  if (!mayDelete) backTo(formData, "file_gone");
  await removeFile(admin, file);
  backTo(formData, "file_deleted");
}

/**
 * Admins only, for cash bookings: the site doesn't track money for those,
 * so an admin releases the finals once they've been paid in person (or
 * locks them again).
 */
export async function setFilesReleased(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  if (user?.role !== "admin") throw new Error("Forbidden");
  const id = z.uuid().safeParse(formData.get("bookingId"));
  if (!id.success) backTo(formData, "error");
  const release = formData.get("release") === "1";

  const admin = createAdminClient();
  const { data } = await admin
    .from("bookings")
    .update(
      release
        ? {
            files_released_at: new Date().toISOString(),
            files_released_by: user.id,
          }
        : {
            files_released_at: null,
            files_released_by: null,
            files_notified_at: null,
          },
    )
    .eq("id", id.data)
    .eq("pay_in_person", true)
    .select("id");
  if (!(data as Pick<Booking, "id">[] | null)?.length)
    backTo(formData, "error");
  if (release) {
    after(() =>
      notifyIfFilesReady(createAdminClient(), id.data).catch((err) =>
        console.error("[files] release notice failed", err),
      ),
    );
  }
  backTo(formData, release ? "files_released" : "files_locked");
}

const LinkInput = z.object({
  bookingId: z.uuid(),
  url: z
    .string()
    .trim()
    .max(2000)
    .refine((v) => {
      try {
        const u = new URL(v);
        return u.protocol === "https:" || u.protocol === "http:";
      } catch {
        return false;
      }
    }),
  label: z.string().trim().max(200).optional(),
});

/**
 * A client sends a link to their files (Google Drive, Dropbox,
 * WeTransfer...) instead of uploading, e.g. when they're too big. Only the
 * person who booked can add one, on a confirmed or finished booking.
 */
export async function addLink(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  if (!user) throw new Error("Forbidden");
  const parsed = LinkInput.safeParse({
    bookingId: formData.get("bookingId"),
    url: formData.get("url"),
    label: formData.get("label") || undefined,
  });
  if (!parsed.success) backTo(formData, "link_invalid");
  const { bookingId, url, label } = parsed.data;

  const admin = createAdminClient();
  const { data } = await admin
    .from("bookings")
    .select("*")
    .eq("id", bookingId)
    .maybeSingle();
  const b = data as Booking | null;
  if (
    !b ||
    b.customer_id !== user.id ||
    !["confirmed", "completed"].includes(b.status)
  )
    backTo(formData, "error");
  const { error } = await admin
    .from("booking_links")
    .insert({
      booking_id: bookingId,
      url,
      label: label || null,
      added_by: user.id,
    });
  if (error) {
    console.error("[files] add link failed", error);
    backTo(formData, "error");
  }
  after(async () => {
    const detail = await loadBookingDetail(createAdminClient(), bookingId);
    if (detail) await notifyClientLink(detail, url, label || null);
  });
  backTo(formData, "link_added");
}

/** Removes a link: whoever added it, or staff. */
export async function removeLink(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  if (!user) throw new Error("Forbidden");
  const id = z.uuid().safeParse(formData.get("linkId"));
  if (!id.success) backTo(formData, "error");
  const admin = createAdminClient();
  const { data } = await admin
    .from("booking_links")
    .select("*")
    .eq("id", id.data)
    .maybeSingle();
  const link = data as BookingLink | null;
  if (!link || (!isStaff(user) && link.added_by !== user.id))
    backTo(formData, "error");
  await admin.from("booking_links").delete().eq("id", link.id);
  backTo(formData, "link_removed");
}
