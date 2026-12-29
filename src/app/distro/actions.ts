"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { getSessionUser, type SessionUser } from "@/lib/auth";
import {
  canEdit,
  normalizeIsrc,
  parseNames,
  RELEASE_TYPES,
  submitProblems,
  validIsrc,
  type DistroViewer,
  type Release,
  type Split,
} from "@/lib/distro/rules";
import {
  distroViewer,
  loadRelease,
  logEvent,
  noticeSubmitted,
  removeAllFiles,
} from "@/lib/distro/server";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * Release editing, shared by the artist's /distro pages and the admin CRM.
 * Every action re-checks who is asking: the artist may change their own
 * release while it's a draft or has changes requested; admins any time.
 */

type Base = "/distro" | "/admin/distro";

const baseOf = (fd: FormData): Base =>
  fd.get("back") === "/admin/distro" ? "/admin/distro" : "/distro";

function done(base: Base, id: string, notice: string, hash = ""): never {
  revalidatePath(`${base}/${id}`);
  revalidatePath(base);
  redirect(`${base}/${id}?notice=${notice}${hash ? `#${hash}` : ""}`);
}

interface Editable {
  user: SessionUser;
  viewer: DistroViewer;
  release: Release;
}

/** The release, if the caller may change it right now. */
async function editable(id: unknown): Promise<Editable | null> {
  const user = await getSessionUser();
  if (!user || !z.uuid().safeParse(id).success) return null;
  const viewer = distroViewer(user);
  const { data } = await createAdminClient()
    .from("distro_releases")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  const release = data as Release | null;
  if (!release || !canEdit(viewer, release)) return null;
  return { user, viewer, release };
}

const who = (e: Editable) =>
  e.viewer.admin && e.release.owner_id !== e.user.id ? " (admin)" : "";

export async function createRelease() {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/distro");
  if (!user.distroAccess) redirect("/distro");
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("distro_releases")
    .insert({
      owner_id: user.id,
      artists: user.fullName ? [user.fullName] : [],
    })
    .select("id")
    .single();
  if (error || !data) {
    console.error("[distro] create failed", error);
    redirect("/distro?notice=error");
  }
  await admin.from("distro_tracks").insert({
    release_id: data.id,
    position: 1,
    artists: user.fullName ? [user.fullName] : [],
  });
  await logEvent(admin, data.id, user.id, "created", "Started the release");
  redirect(`/distro/${data.id}`);
}

const text = (fd: FormData, k: string, max = 200) =>
  String(fd.get(k) ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, max);

export async function saveRelease(fd: FormData) {
  const base = baseOf(fd);
  const id = String(fd.get("releaseId"));
  const e = await editable(id);
  if (!e) redirect(base);
  const upc = String(fd.get("upc") ?? "").replace(/\D/g, "");
  if (upc.length > 14) done(base, id, "bad_upc", "info");
  const date = String(fd.get("release_date") ?? "");
  const type = String(fd.get("release_type"));
  const { error } = await createAdminClient()
    .from("distro_releases")
    .update({
      title: text(fd, "title"),
      version: text(fd, "version", 100),
      artists: parseNames(String(fd.get("artists") ?? "")),
      label: text(fd, "label"),
      release_type: (RELEASE_TYPES as readonly string[]).includes(type)
        ? type
        : "single",
      genre: text(fd, "genre", 80),
      language: text(fd, "language", 80),
      release_date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
      c_line: text(fd, "c_line"),
      p_line: text(fd, "p_line"),
      upc,
    })
    .eq("id", id);
  if (error) {
    console.error("[distro] save failed", error);
    done(base, id, "error", "info");
  }
  await logEvent(
    createAdminClient(),
    id,
    e.user.id,
    "edit",
    `Edited the release info${who(e)}`,
  );
  done(base, id, "saved", "info");
}

export async function addTrack(fd: FormData) {
  const base = baseOf(fd);
  const id = String(fd.get("releaseId"));
  const e = await editable(id);
  if (!e) redirect(base);
  const admin = createAdminClient();
  const { data: last } = await admin
    .from("distro_tracks")
    .select("position")
    .eq("release_id", id)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const position = (last?.position ?? 0) + 1;
  if (position > 50) done(base, id, "too_many_tracks", "tracks");
  await admin
    .from("distro_tracks")
    .insert({ release_id: id, position, artists: e.release.artists });
  await logEvent(
    admin,
    id,
    e.user.id,
    "edit",
    `Added track ${position}${who(e)}`,
  );
  done(base, id, "track_added", `track-${position}`);
}

async function trackOf(fd: FormData) {
  const trackId = String(fd.get("trackId"));
  if (!z.uuid().safeParse(trackId).success) return null;
  const { data } = await createAdminClient()
    .from("distro_tracks")
    .select("id, release_id, position, title")
    .eq("id", trackId)
    .maybeSingle();
  if (!data) return null;
  const e = await editable(data.release_id);
  return e
    ? {
        e,
        track: data as {
          id: string;
          release_id: string;
          position: number;
          title: string;
        },
      }
    : null;
}

export async function saveTrack(fd: FormData) {
  const base = baseOf(fd);
  const t = await trackOf(fd);
  if (!t) redirect(base);
  const id = t.track.release_id;
  const isrc = normalizeIsrc(String(fd.get("isrc") ?? ""));
  if (isrc && !validIsrc(isrc))
    done(base, id, "bad_isrc", `track-${t.track.position}`);
  const { error } = await createAdminClient()
    .from("distro_tracks")
    .update({
      title: text(fd, "title"),
      version: text(fd, "version", 100),
      artists: parseNames(String(fd.get("artists") ?? "")),
      writers: parseNames(String(fd.get("writers") ?? "")),
      producers: parseNames(String(fd.get("producers") ?? "")),
      isrc,
      explicit: fd.get("explicit") === "on",
      lyrics: String(fd.get("lyrics") ?? "")
        .replace(/\r\n/g, "\n")
        .trim()
        .slice(0, 20000),
    })
    .eq("id", t.track.id);
  if (error) {
    console.error("[distro] track save failed", error);
    done(base, id, "error", `track-${t.track.position}`);
  }
  await logEvent(
    createAdminClient(),
    id,
    t.e.user.id,
    "edit",
    `Edited track ${t.track.position}${who(t.e)}`,
  );
  done(base, id, "saved", `track-${t.track.position}`);
}

export async function moveTrack(fd: FormData) {
  const base = baseOf(fd);
  const t = await trackOf(fd);
  if (!t) redirect(base);
  const id = t.track.release_id;
  const target = t.track.position + (fd.get("dir") === "up" ? -1 : 1);
  const admin = createAdminClient();
  const { data: other } = await admin
    .from("distro_tracks")
    .select("id")
    .eq("release_id", id)
    .eq("position", target)
    .maybeSingle();
  if (other) {
    await admin
      .from("distro_tracks")
      .update({ position: t.track.position })
      .eq("id", other.id);
    await admin
      .from("distro_tracks")
      .update({ position: target })
      .eq("id", t.track.id);
    await logEvent(
      admin,
      id,
      t.e.user.id,
      "edit",
      `Moved track ${t.track.position} to ${target}${who(t.e)}`,
    );
  }
  done(base, id, "moved", `track-${target}`);
}

export async function deleteTrack(fd: FormData) {
  const base = baseOf(fd);
  const t = await trackOf(fd);
  if (!t) redirect(base);
  const id = t.track.release_id;
  const admin = createAdminClient();
  await removeAllFiles(admin, { track_id: t.track.id });
  await admin.from("distro_tracks").delete().eq("id", t.track.id);
  // Close the gap in the numbering.
  const { data: rest } = await admin
    .from("distro_tracks")
    .select("id, position")
    .eq("release_id", id)
    .order("position");
  for (const [i, r] of (rest ?? []).entries())
    if (r.position !== i + 1)
      await admin
        .from("distro_tracks")
        .update({ position: i + 1 })
        .eq("id", r.id);
  await logEvent(
    admin,
    id,
    t.e.user.id,
    "edit",
    `Deleted track ${t.track.position}${t.track.title ? ` (${t.track.title})` : ""}${who(t.e)}`,
  );
  done(base, id, "track_deleted", "tracks");
}

const SplitIn = z.object({
  name: z.string().trim().max(200),
  email: z.string().trim().max(200),
  role: z.string().trim().max(80),
  share: z.coerce.number().min(0).max(100),
});

export async function saveSplits(fd: FormData) {
  const base = baseOf(fd);
  const id = String(fd.get("releaseId"));
  const e = await editable(id);
  if (!e) redirect(base);
  let raw: unknown;
  try {
    raw = JSON.parse(String(fd.get("splits") ?? "[]"));
  } catch {
    done(base, id, "error", "splits");
  }
  const parsed = z.array(SplitIn).max(30).safeParse(raw);
  if (!parsed.success) done(base, id, "error", "splits");
  const splits: Split[] = parsed.data
    .filter((s) => s.name || s.email || s.share)
    .map((s) => ({ ...s, share: Math.round(s.share * 100) / 100 }));
  await createAdminClient()
    .from("distro_releases")
    .update({ splits })
    .eq("id", id);
  await logEvent(
    createAdminClient(),
    id,
    e.user.id,
    "edit",
    `Edited the splits${who(e)}`,
  );
  done(base, id, "saved", "splits");
}

/** The artist sends the release in for review. */
export async function submitRelease(fd: FormData) {
  const id = String(fd.get("releaseId"));
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/distro");
  const admin = createAdminClient();
  const b = await loadRelease(admin, id);
  if (
    !b ||
    b.release.owner_id !== user.id ||
    !user.distroAccess ||
    !["draft", "changes_requested"].includes(b.release.status)
  )
    redirect("/distro");
  if (submitProblems(b.release, b.tracks, b.files).length)
    done("/distro", id, "incomplete", "submit");
  const resubmit = b.release.status === "changes_requested";
  const { data: updated } = await admin
    .from("distro_releases")
    .update({ status: "submitted", submitted_at: new Date().toISOString() })
    .eq("id", id)
    .in("status", ["draft", "changes_requested"])
    .select("*")
    .maybeSingle();
  if (!updated) done("/distro", id, "error");
  await logEvent(
    admin,
    id,
    user.id,
    "status",
    resubmit ? "Resubmitted after changes" : "Submitted for review",
  );
  after(() => noticeSubmitted(admin, { ...b, release: updated as Release }));
  done("/distro", id, "submitted");
}

/** Deletes a release and its files. Artists: drafts only. Admins: anything not yet delivered. */
export async function deleteRelease(fd: FormData) {
  const base = baseOf(fd);
  const id = String(fd.get("releaseId"));
  const e = await editable(id);
  if (!e) redirect(base);
  const allowed = e.viewer.admin
    ? !["delivered", "live"].includes(e.release.status)
    : e.release.status === "draft";
  if (!allowed) done(base, id, "cant_delete");
  const admin = createAdminClient();
  await removeAllFiles(admin, { release_id: id });
  await admin.from("distro_releases").delete().eq("id", id);
  revalidatePath(base);
  redirect(`${base}?notice=deleted`);
}
