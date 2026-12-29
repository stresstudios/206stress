import { type NextRequest } from "next/server";
import { partCount, partSizeFor } from "@/lib/delivery-rules";
import { ownDistroUpload } from "@/lib/distro/access";
import { removeDistroFile } from "@/lib/distro/server";
import { caller, json, notFound } from "@/lib/file-access";
import { listParts } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/server";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/distro/uploads/:id — parts already uploaded, to resume. */
export async function GET(request: NextRequest, ctx: Ctx) {
  const who = await caller(request, { mutating: false });
  if (who instanceof Response) return who;
  const file = await ownDistroUpload((await ctx.params).id, who.user);
  if (!file) return notFound();
  const partSize = partSizeFor(file.size_bytes);
  const count = partCount(file.size_bytes, partSize);
  const done = (await listParts(file.r2_key, file.upload_id!))
    .filter(
      (p) =>
        p.size ===
        (p.partNumber === count
          ? file.size_bytes - partSize * (count - 1)
          : partSize),
    )
    .map((p) => p.partNumber);
  return json({ fileId: file.id, partSize, partCount: count, done });
}

/** DELETE /api/distro/uploads/:id — gives up on an unfinished upload. */
export async function DELETE(request: NextRequest, ctx: Ctx) {
  const who = await caller(request, { mutating: true });
  if (who instanceof Response) return who;
  const file = await ownDistroUpload((await ctx.params).id, who.user);
  if (!file) return notFound();
  await removeDistroFile(createAdminClient(), file);
  return json({ ok: true });
}
