"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { normalizePhone } from "@/lib/phone";
import { createAdminClient, createClient } from "@/lib/supabase/server";

export interface ProfileState {
  ok?: boolean;
  error?: string;
}

const Input = z.object({
  fullName: z.string().trim().min(1, "Enter your name.").max(100),
  email: z.email("Enter a valid email address.").max(200),
  phone: z.string().trim().max(30),
});

/**
 * Saves the signed-in user's name, contact email and phone. The email is
 * where receipts, quotes and reminders go. A phone number used to sign in
 * is the account's identity and cannot be changed here.
 */
export async function updateProfile(_prev: ProfileState, formData: FormData): Promise<ProfileState> {
  const user = await getSessionUser();
  if (!user) return { error: "Your session has ended. Sign in again." };

  const parsed = Input.safeParse({
    fullName: formData.get("fullName") ?? "",
    email: String(formData.get("email") ?? "").trim(),
    phone: formData.get("phone") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check your details." };
  const { fullName, email } = parsed.data;

  const {
    data: { user: authUser },
  } = await (await createClient()).auth.getUser();
  const signInPhone = authUser?.phone ? `+${authUser.phone.replace(/^\+/, "")}` : null;

  let phone = signInPhone;
  if (!signInPhone && parsed.data.phone) {
    phone = normalizePhone(parsed.data.phone);
    if (!phone) return { error: "Enter a mobile number like (555) 123-4567, or +44… for other countries." };
  }

  // Service role because `email` is not a column browsers may write; the
  // update is limited to the caller's own row.
  const { error } = await createAdminClient()
    .from("profiles")
    .update({ full_name: fullName, email: email.toLowerCase(), phone: phone || null })
    .eq("id", user.id);
  if (error) return { error: "Couldn't save your details. Try again." };

  revalidatePath("/account");
  return { ok: true };
}

/**
 * After a sign-in email or phone is added or changed, copies it into the
 * profile's contact details: the sign-in phone always, the email only when
 * the profile has none yet (people may want receipts at another address).
 */
export async function syncContactFromLogin(): Promise<void> {
  const {
    data: { user: authUser },
  } = await (await createClient()).auth.getUser();
  if (!authUser) return;
  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("email")
    .eq("id", authUser.id)
    .maybeSingle();
  const update: { phone?: string; email?: string } = {};
  if (authUser.phone) update.phone = `+${authUser.phone.replace(/^\+/, "")}`;
  if (authUser.email && !profile?.email) update.email = authUser.email.toLowerCase();
  if (Object.keys(update).length) {
    await admin.from("profiles").update(update).eq("id", authUser.id);
  }
  revalidatePath("/account");
}

/**
 * The customer's choice about the studio using their work, name or images
 * to promote Stress Studios. Allowed unless they tick the box (see the terms).
 */
export async function setPromoOptOut(formData: FormData) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/account");
  const optOut = formData.get("promoOptOut") === "on";
  const { error } = await createAdminClient()
    .from("profiles")
    .update({ promo_opt_out: optOut })
    .eq("id", user.id);
  if (error) console.error("[account] promo choice failed", error);
  revalidatePath("/account");
  redirect(`/account?promo=${error ? "error" : "saved"}#promotion`);
}
