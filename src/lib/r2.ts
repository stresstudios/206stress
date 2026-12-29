import "server-only";
import { AwsClient } from "aws4fetch";

/**
 * Cloudflare R2, through its S3-compatible API. The bucket is private: the
 * browser only ever gets short-lived signed links, made here after the
 * caller has been checked. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
 * R2_SECRET_ACCESS_KEY and R2_BUCKET (an API token with Object Read & Write
 * on that one bucket).
 */

/** How long a signed upload or download link works. */
export const LINK_SECONDS = 15 * 60;

interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export function r2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket };
}

export const r2Configured = () => r2Config() !== null;

export class R2Error extends Error {}

function setup() {
  const cfg = r2Config();
  if (!cfg) throw new R2Error("R2 is not configured");
  const client = new AwsClient({
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    service: "s3",
    region: "auto",
  });
  return { cfg, client };
}

/** Each path segment of a key, percent-encoded the way S3 signing expects. */
const encodeKey = (key: string) =>
  key
    .split("/")
    .map((s) =>
      encodeURIComponent(s).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    )
    .join("/");

function objectUrl(
  cfg: R2Config,
  key: string,
  query: Record<string, string> = {},
): URL {
  // R2_ENDPOINT is only for tests against a local S3-compatible server.
  const base =
    process.env.R2_ENDPOINT?.replace(/\/$/, "") ||
    `https://${cfg.accountId}.r2.cloudflarestorage.com`;
  const url = new URL(
    `${base}/${encodeURIComponent(cfg.bucket)}/${encodeKey(key)}`,
  );
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return url;
}

async function presign(
  method: "GET" | "PUT",
  key: string,
  query: Record<string, string>,
) {
  const { cfg, client } = setup();
  const url = objectUrl(cfg, key, {
    ...query,
    "X-Amz-Expires": String(LINK_SECONDS),
  });
  const signed = await client.sign(url.toString(), {
    method,
    aws: { signQuery: true },
  });
  return signed.url;
}

/** `attachment` header value for a download, safe for any file name. */
export function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** A link that downloads the object as fileName, for LINK_SECONDS. */
export const signedDownloadUrl = (key: string, fileName: string) =>
  presign("GET", key, {
    "response-content-disposition": contentDisposition(fileName),
  });

/** A link the browser PUTs one part of a multipart upload to. */
export const signedPartUrl = (
  key: string,
  uploadId: string,
  partNumber: number,
) => presign("PUT", key, { partNumber: String(partNumber), uploadId });

async function call(
  method: string,
  key: string,
  query: Record<string, string>,
  init: RequestInit = {},
) {
  const { cfg, client } = setup();
  const res = await client.fetch(objectUrl(cfg, key, query).toString(), {
    method,
    ...init,
  });
  if (!res.ok && !(method === "DELETE" && res.status === 404)) {
    throw new R2Error(
      `R2 ${method} returned ${res.status}: ${(await res.text()).slice(0, 300)}`,
    );
  }
  return res;
}

const tag = (xml: string, name: string) =>
  xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1];

/** Starts a multipart upload and returns its id. */
export async function createMultipartUpload(
  key: string,
  contentType: string,
): Promise<string> {
  // The empty "uploads" query is required by the S3 API.
  const res = await call(
    "POST",
    key,
    { uploads: "" },
    { headers: { "content-type": contentType } },
  );
  const id = tag(await res.text(), "UploadId");
  if (!id) throw new R2Error("R2 returned no UploadId");
  return id;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
  size: number;
}

/** Every part uploaded so far, in order. Used to resume and to finish. */
export async function listParts(
  key: string,
  uploadId: string,
): Promise<UploadedPart[]> {
  const parts: UploadedPart[] = [];
  let marker = "0";
  for (let page = 0; page < 20; page++) {
    const xml = await (
      await call("GET", key, {
        uploadId,
        "max-parts": "1000",
        "part-number-marker": marker,
      })
    ).text();
    for (const m of xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
      parts.push({
        partNumber: Number(tag(m[1], "PartNumber")),
        etag: (tag(m[1], "ETag") ?? "").replace(/&quot;/g, '"'),
        size: Number(tag(m[1], "Size")),
      });
    }
    if (tag(xml, "IsTruncated") !== "true") break;
    marker =
      tag(xml, "NextPartNumberMarker") ?? String(parts.at(-1)?.partNumber ?? 0);
  }
  return parts.sort((a, b) => a.partNumber - b.partNumber);
}

const xmlEscape = (s: string) =>
  s.replace(
    /[<>&'"]/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        "'": "&apos;",
        '"': "&quot;",
      })[c]!,
  );

export async function completeMultipartUpload(
  key: string,
  uploadId: string,
  parts: UploadedPart[],
) {
  const body =
    "<CompleteMultipartUpload>" +
    parts
      .map(
        (p) =>
          `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${xmlEscape(p.etag)}</ETag></Part>`,
      )
      .join("") +
    "</CompleteMultipartUpload>";
  const res = await call(
    "POST",
    key,
    { uploadId },
    { body, headers: { "content-type": "application/xml" } },
  );
  // S3 can report a failure inside a 200 response.
  const text = await res.text();
  if (text.includes("<Error>"))
    throw new R2Error(`R2 could not finish the upload: ${text.slice(0, 300)}`);
}

export async function abortMultipartUpload(key: string, uploadId: string) {
  await call("DELETE", key, { uploadId });
}

export async function deleteObject(key: string) {
  await call("DELETE", key, {});
}

/** A link that opens the object in the browser (to play audio or show an image), for LINK_SECONDS. */
export const signedViewUrl = (key: string) => presign("GET", key, {});

/** The first `bytes` bytes of an object, for checking its format. */
export async function readObjectStart(
  key: string,
  bytes: number,
): Promise<Uint8Array> {
  const res = await call(
    "GET",
    key,
    {},
    {
      headers: { range: `bytes=0-${bytes - 1}` },
    },
  );
  return new Uint8Array(await res.arrayBuffer());
}

/** The whole object as a stream, for building an export without holding it in memory. */
export async function objectStream(
  key: string,
): Promise<ReadableStream<Uint8Array>> {
  const res = await call("GET", key, {});
  if (!res.body) throw new R2Error("R2 returned an empty body");
  return res.body;
}
