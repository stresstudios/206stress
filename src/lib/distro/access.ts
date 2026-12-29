import "server-only";
import { z } from "zod";
import type { SessionUser } from "../auth";
import { createAdminClient } from "../supabase/server";
import type { DistroFile, Release } from "./rules";

/** Shared lookups for the distro API routes. */

export async function loadReleaseRow(id: unknown): Promise<Release | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const { data } = await createAdminClient()
    .from("distro_releases")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return (data as Release | null) ?? null;
}

export async function loadDistroFile(id: unknown): Promise<DistroFile | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const { data } = await createAdminClient()
    .from("distro_files")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return (data as DistroFile | null) ?? null;
}

/** The caller's own unfinished upload, or null. */
export async function ownDistroUpload(
  id: unknown,
  user: SessionUser,
): Promise<DistroFile | null> {
  const f = await loadDistroFile(id);
  return f &&
    f.status === "uploading" &&
    f.uploaded_by === user.id &&
    f.upload_id
    ? f
    : null;
}
