import { NextResponse, type NextRequest } from "next/server";
import { canDownload } from "@/lib/delivery-rules";
import { caller, loadBooking, loadFile, notFound } from "@/lib/file-access";
import { signedDownloadUrl } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * GET /api/files/:id/download — checks the caller may have the file, then
 * sends them to a signed R2 link that works for about 15 minutes. The
 * client's first download of a preview or final is recorded: downloaded
 * files are cleared from storage a few days later to keep space free.
 */
export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const who = await caller(request, { mutating: false });
  if (who instanceof Response) {
    // Signed out: send them to sign in and come back.
    if (who.status === 401) {
      const next = `/api/files/${(await ctx.params).id}/download`;
      return NextResponse.redirect(
        new URL(`/login?next=${encodeURIComponent(next)}`, request.url),
      );
    }
    return who;
  }
  const file = await loadFile((await ctx.params).id);
  const booking = file ? await loadBooking(file.booking_id) : null;
  // Same answer for "missing", "not yours" and "locked", so nothing can be probed.
  if (!file || !booking || !canDownload(who.viewer, booking, file))
    return notFound();

  if (!who.viewer.staff && file.kind !== "client" && !file.downloaded_at) {
    await createAdminClient()
      .from("booking_files")
      .update({ downloaded_at: new Date().toISOString() })
      .eq("id", file.id)
      .is("downloaded_at", null);
  }
  const url = await signedDownloadUrl(file.r2_key, file.file_name);
  return NextResponse.redirect(url, {
    status: 302,
    headers: { "cache-control": "no-store" },
  });
}
