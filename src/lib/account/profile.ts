import "server-only";
import { createClient } from "../supabase/server";

export interface AccountProfile {
  fullName: string;
  email: string;
  phone: string;
  phoneIsLogin: boolean;
  complete: boolean;
  /** The email and phone this account signs in with (may differ from contact details). */
  loginEmail: string | null;
  loginPhone: string | null;
}

/** The signed-in user's editable details, or null when signed out. */
export async function loadAccountProfile(): Promise<AccountProfile | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: p } = await supabase
    .from("profiles")
    .select("full_name, email, phone")
    .eq("id", user.id)
    .maybeSingle();
  const fullName = p?.full_name ?? "";
  const email = p?.email ?? user.email ?? "";
  return {
    fullName,
    email,
    phone: p?.phone ?? "",
    phoneIsLogin: !!user.phone,
    complete: !!fullName && !!email,
    loginEmail: user.email || null,
    loginPhone: user.phone ? `+${user.phone.replace(/^\+/, "")}` : null,
  };
}
