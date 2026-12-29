"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";

const Input = z.object({
  userId: z.uuid(),
  on: z.enum(["true", "false"]),
});

/**
 * Admin only: turns distribution access on or off for a customer account.
 * It's a flag beside the role, so the account keeps everything else.
 */
export async function setDistroAccess(formData: FormData) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") return;
  const parsed = Input.safeParse({
    userId: formData.get("userId"),
    on: formData.get("on"),
  });
  if (!parsed.success) return;
  const admin = createAdminClient();
  const { error } = await admin
    .from("profiles")
    .update({ distro_access: parsed.data.on === "true" })
    .eq("id", parsed.data.userId)
    .eq("role", "customer");
  if (error) console.error("[users] distro access change failed", error);
  revalidatePath("/admin/users");
}
