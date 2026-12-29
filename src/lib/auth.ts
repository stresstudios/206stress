import "server-only";
import { NextResponse } from "next/server";
import { createClient } from "./supabase/server";
import type { UserRole } from "./types";

export interface SessionUser {
  id: string;
  email: string | null;
  fullName: string | null;
  role: UserRole;
  /** May use the distribution pages (set by an admin; separate from role). */
  distroAccess: boolean;
  /** Asked us not to use their work, name or images to promote the studio. */
  promoOptOut: boolean;
}

/**
 * The signed-in user with their role read from `profiles`. The role is never
 * taken from the JWT or user metadata, both of which can be stale or
 * user-controlled.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, full_name, email, is_active, distro_access, promo_opt_out")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile || !profile.is_active) return null;

  return {
    id: user.id,
    email: profile.email ?? user.email ?? null,
    fullName: profile.full_name,
    role: profile.role as UserRole,
    distroAccess: Boolean(profile.distro_access),
    promoOptOut: Boolean(profile.promo_opt_out),
  };
}

export const isStaff = (u: SessionUser | null) =>
  !!u && (u.role === "employee" || u.role === "admin");

/**
 * Route-handler guard. Returns the user, or a ready-made 401/403 response:
 *
 *   const auth = await requireRole("employee", "admin");
 *   if (auth instanceof NextResponse) return auth;
 */
export async function requireRole(
  ...roles: UserRole[]
): Promise<SessionUser | NextResponse> {
  const user = await getSessionUser();
  if (!user)
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (roles.length && !roles.includes(user.role)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  return user;
}
