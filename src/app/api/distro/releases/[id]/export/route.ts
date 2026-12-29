import { downloadZip } from "client-zip";
import { type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  metadataCsv,
  splitsCsv,
  trackBaseName,
  trackFileName,
} from "@/lib/distro/rules";
import { loadRelease, logEvent } from "@/lib/distro/server";
import { json, notFound } from "@/lib/file-access";
import { contentDisposition, objectStream, r2Configured } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * GET /api/distro/releases/:id/export — admins only. A zip for delivering
 * to Symphonic: the cover art, each track's audio named "01 - Title.wav",
 * metadata.csv (one row per track), splits.csv and any lyrics. Files are
 * streamed from R2 into the zip as it downloads, never held in memory.
 */
export async function GET(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") return notFound();
  if (!r2Configured()) return json({ error: "not_configured" }, 503);
  const admin = createAdminClient();
  const b = await loadRelease(admin, (await ctx.params).id);
  if (!b) return notFound();
  const { release: r, tracks, files } = b;
  const ready = files.filter((f) => f.status === "ready");

  const folder = `${(r.artists[0] || "Artist").replace(/[\\/:*?"<>|]+/g, "_")} - ${(r.title || "Untitled").replace(/[\\/:*?"<>|]+/g, "_")}`;
  const now = new Date();
  const entries: {
    name: string;
    size: number;
    open: () => Promise<ReadableStream<Uint8Array>> | string;
  }[] = [];
  const text = (name: string, body: string) =>
    entries.push({
      name: `${folder}/${name}`,
      size: new TextEncoder().encode(body).length,
      open: () => body,
    });

  const art = ready.find((f) => f.kind === "artwork");
  if (art) {
    const ext =
      art.file_name
        .match(/\.(jpe?g|png)$/i)?.[1]
        .toLowerCase()
        .replace("jpeg", "jpg") ?? "jpg";
    entries.push({
      name: `${folder}/artwork.${ext}`,
      size: art.size_bytes,
      open: () => objectStream(art.r2_key),
    });
  }
  for (const t of tracks) {
    const audio = ready.find((f) => f.kind === "audio" && f.track_id === t.id);
    if (audio)
      entries.push({
        name: `${folder}/${trackFileName(t, audio)}`,
        size: audio.size_bytes,
        open: () => objectStream(audio.r2_key),
      });
    if (t.lyrics.trim()) text(`lyrics/${trackBaseName(t)}.txt`, t.lyrics);
  }
  text("metadata.csv", metadataCsv(r, tracks, ready));
  text("splits.csv", splitsCsv(r));

  async function* inputs() {
    for (const e of entries)
      yield {
        name: e.name,
        lastModified: now,
        size: e.size,
        input: await e.open(),
      };
  }
  await logEvent(admin, r.id, user.id, "export", "Exported for Symphonic");
  const zip = downloadZip(inputs(), {
    metadata: entries.map((e) => ({ name: e.name, size: e.size })),
  });
  return new Response(zip.body, {
    headers: {
      "content-type": "application/zip",
      "content-length": zip.headers.get("content-length") ?? "",
      "content-disposition": contentDisposition(`${folder}.zip`),
      "cache-control": "no-store",
    },
  });
}
