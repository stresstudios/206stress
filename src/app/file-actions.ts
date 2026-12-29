"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { getSessionUser, isStaff } from "@/lib/auth";
import { notifyIfFilesReady, removeFile } from "@/lib/deliveries";
import { createAdminClient } from "@/lib/supabase/server";
import type { Booking, BookingFile } from "@/lib/types";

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
