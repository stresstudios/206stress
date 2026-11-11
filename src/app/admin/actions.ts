"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";

const Input = z.object({
  userId: z.uuid(),
  role: z.enum(["customer", "employee", "admin"]),
});

/**
 * Changes a user's role. Server Actions are public HTTP endpoints, so the
 * admin check is repeated here rather than trusted from the page.
 */
export async function setUserRole(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");

  const { userId, role } = Input.parse({
    userId: formData.get("userId"),
    role: formData.get("role"),
  });
  // Stops the last admin locking everyone out by demoting themselves.
  if (userId === actor.id && role !== "admin") {
    throw new Error("You cannot remove your own admin role");
  }

  const { error } = await createAdminClient().from("profiles").update({ role }).eq("id", userId);
  if (error) throw new Error(error.message);
  revalidatePath("/admin");
}
