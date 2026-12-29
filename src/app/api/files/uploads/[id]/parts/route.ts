import { type NextRequest } from "next/server";
import { z } from "zod";
import { partCount, partSizeFor } from "@/lib/delivery-rules";
import { caller, json, notFound, ownUpload } from "@/lib/file-access";
import { signedPartUrl } from "@/lib/r2";

const Body = z.object({
  partNumbers: z.array(z.number().int().min(1).max(10_000)).min(1).max(50),
});

/**
 * POST /api/files/uploads/:id/parts — short-lived links for the browser to
 * PUT these parts to R2. Asked for a few at a time as the upload goes, so a
 * long upload never holds an expired link.
 */
export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const who = await caller(request, { mutating: true });
  if (who instanceof Response) return who;
  const file = await ownUpload((await ctx.params).id, who.user);
  if (!file) return notFound();
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "invalid" }, 400);
  const count = partCount(file.size_bytes, partSizeFor(file.size_bytes));
  if (parsed.data.partNumbers.some((n) => n > count))
    return json({ error: "invalid" }, 400);

  const urls = await Promise.all(
    parsed.data.partNumbers.map(async (n) => ({
      partNumber: n,
      url: await signedPartUrl(file.r2_key, file.upload_id!, n),
    })),
  );
  return json({ urls });
}
