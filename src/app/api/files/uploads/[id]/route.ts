import { type NextRequest } from "next/server";
import { removeFile } from "@/lib/deliveries";
import { partCount, partSizeFor } from "@/lib/delivery-rules";
import { caller, json, notFound, ownUpload } from "@/lib/file-access";
import { listParts } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/server";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/files/uploads/:id — which parts of an unfinished upload are
 * already in R2, so the browser can pick up where it left off.
 */
export async function GET(request: NextRequest, ctx: Ctx) {
  const who = await caller(request, { mutating: false });
  if (who instanceof Response) return who;
  const file = await ownUpload((await ctx.params).id, who.user);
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

/** DELETE /api/files/uploads/:id — gives up on an unfinished upload. */
export async function DELETE(request: NextRequest, ctx: Ctx) {
  const who = await caller(request, { mutating: true });
  if (who instanceof Response) return who;
  const file = await ownUpload((await ctx.params).id, who.user);
  if (!file) return notFound();
  await removeFile(createAdminClient(), file);
  return json({ ok: true });
}
