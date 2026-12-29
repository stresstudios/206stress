/**
 * The upload path end to end against a real S3-compatible server, doing
 * what the browser and the API routes do: start a multipart upload, sign
 * part links, PUT each part with no credentials (like the browser), resume
 * from ListParts, finish, then download through a signed link.
 *
 * Skipped unless R2_ENDPOINT points at a test server, e.g.:
 *   moto_server -p 5055 &
 *   R2_ENDPOINT=http://127.0.0.1:5055 npx vitest run tests/r2-upload.integration.test.ts
 */
import { beforeAll, describe, expect, it } from "vitest";

const endpoint = process.env.R2_ENDPOINT;
const MIB = 1024 ** 2;

describe.skipIf(!endpoint)("R2 uploads against a test S3 server", () => {
  let r2: typeof import("@/lib/r2");
  beforeAll(async () => {
    Object.assign(process.env, {
      R2_ACCOUNT_ID: "test",
      R2_ACCESS_KEY_ID: "test",
      R2_SECRET_ACCESS_KEY: "test",
      R2_BUCKET: "stressdeliveries",
    });
    // A test server needs the bucket made first; R2's already exists.
    await fetch(`${endpoint}/stressdeliveries`, { method: "PUT" });
    r2 = await import("@/lib/r2");
  });

  it("uploads a client's file in parts, resumes, finishes and downloads it intact", async () => {
    // 12 MiB in 5 MiB parts: two full parts and a short last one.
    const size = 12 * MIB;
    const partSize = 5 * MIB;
    const data = new Uint8Array(size);
    for (let i = 0; i < size; i++) data[i] = (i * 31 + 7) % 251;
    const key = "bookings/test/client/abc/Stems_v1.wav";

    const uploadId = await r2.createMultipartUpload(key, "audio/wav");
    const putPart = async (n: number) => {
      const url = await r2.signedPartUrl(key, uploadId, n);
      expect(new URL(url).searchParams.get("X-Amz-Expires")).toBe("900");
      const res = await fetch(url, {
        method: "PUT",
        body: new Blob([data.slice((n - 1) * partSize, n * partSize)]),
      });
      expect(res.status).toBe(200);
    };

    // The tab closes after part 1; picking the file again resumes.
    await putPart(1);
    const resumed = await r2.listParts(key, uploadId);
    expect(resumed.map((p) => p.partNumber)).toEqual([1]);
    await putPart(2);
    await putPart(3);

    // What the complete route checks before finishing.
    const parts = await r2.listParts(key, uploadId);
    expect(parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
    expect(parts.reduce((s, p) => s + p.size, 0)).toBe(size);
    await r2.completeMultipartUpload(key, uploadId, parts);

    const link = await r2.signedDownloadUrl(key, "Stems v1.wav");
    const res = await fetch(link);
    expect(res.status).toBe(200);
    const got = new Uint8Array(await res.arrayBuffer());
    expect(got.length).toBe(size);
    expect(got.every((b, i) => b === data[i])).toBe(true);

    await r2.deleteObject(key);
    // Gone: S3-style servers answer 403 or 404 for a missing object.
    const after = await fetch(await r2.signedDownloadUrl(key, "x"));
    expect([403, 404]).toContain(after.status);
  }, 60_000);

  it("abandons an upload cleanly when cancelled", async () => {
    const key = "bookings/test/client/def/Reference.mp3";
    const uploadId = await r2.createMultipartUpload(key, "audio/mpeg");
    await r2.abortMultipartUpload(key, uploadId);
    await expect(r2.listParts(key, uploadId)).rejects.toThrow();
  });
});
