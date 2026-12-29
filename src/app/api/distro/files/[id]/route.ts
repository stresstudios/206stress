import { NextResponse, type NextRequest } from "next/server";
import { loadDistroFile, loadReleaseRow } from "@/lib/distro/access";
import { canView } from "@/lib/distro/rules";
import { distroViewer } from "@/lib/distro/server";
import { caller, notFound } from "@/lib/file-access";
import { signedDownloadUrl, signedViewUrl } from "@/lib/r2";

/**
 * GET /api/distro/files/:id — sends the release's owner or an admin to a
 * short-lived R2 link: to play or show the file, or with ?download=1 to
 * save it.
 */
export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const who = await caller(request, { mutating: false });
  if (who instanceof Response) return who;
  const file = await loadDistroFile((await ctx.params).id);
  const release = file ? await loadReleaseRow(file.release_id) : null;
  if (
    !file ||
    file.status !== "ready" ||
    !release ||
    !canView(distroViewer(who.user), release)
  )
    return notFound();
  const url =
    request.nextUrl.searchParams.get("download") === "1"
      ? await signedDownloadUrl(file.r2_key, file.file_name)
      : await signedViewUrl(file.r2_key);
  return NextResponse.redirect(url, {
    status: 302,
    headers: { "cache-control": "no-store" },
  });
}
