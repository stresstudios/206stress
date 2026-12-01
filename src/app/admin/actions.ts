"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";

const Input = z.object({
  userId: z.uuid(),
  role: z.enum(["customer", "employee", "admin"]),
});

const LimitInput = z.object({
  serviceId: z.uuid(),
  // Blank means "no limit".
  maxHours: z.union([z.literal(""), z.coerce.number().int().min(1).max(168)]),
});

/**
 * Sets or clears the longest session customers can book for an hourly
 * service. A blank value removes the limit.
 */
export async function setServiceMaxHours(formData: FormData): Promise<void> {
  const actor = await getSessionUser();
  if (actor?.role !== "admin") throw new Error("Forbidden");

  const { serviceId, maxHours } = LimitInput.parse({
    serviceId: formData.get("serviceId"),
    maxHours: String(formData.get("maxHours") ?? "").trim(),
  });

  const admin = createAdminClient();
  const { data: service, error: readErr } = await admin
    .from("services")
    .select("min_hours")
    .eq("id", serviceId)
    .single();
  if (readErr) throw new Error(readErr.message);
  // Raising the limit below the minimum would make the service unbookable.
  const value = maxHours === "" ? null : Math.max(maxHours, service.min_hours as number);

  const { error } = await admin.from("services").update({ max_hours: value }).eq("id", serviceId);
  if (error) throw new Error(error.message);
  revalidatePath("/admin");
}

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
