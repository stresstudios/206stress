/**
 * Browser side of an upload straight to R2 in parts. The site signs links
 * for a few parts at a time; failed parts are retried, and an upload cut
 * off part way (closed tab, lost connection) resumes when the same file is
 * picked again.
 *
 * The API at `base` (for example /api/files/uploads) answers:
 *   POST base               starts: { fileId, partSize, partCount }
 *   GET  base/:id           resume: { fileId, partSize, partCount, done }
 *   POST base/:id/parts     links:  { urls: [{ partNumber, url }] }
 *   POST base/:id/complete  finish
 */

interface Plan {
  fileId: string;
  partSize: number;
  partCount: number;
  /** Parts already in R2 when resuming. */
  done: number[];
}

const PARALLEL = 4;
const TRIES = 4;

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error ?? `http_${res.status}`) as Error & {
      detail?: string;
    };
    if (typeof body.detail === "string") err.detail = body.detail;
    throw err;
  }
  return body as T;
}

/** PUTs one part straight to R2, reporting progress. */
function putPart(
  url: string,
  blob: Blob,
  onProgress: (n: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () =>
      xhr.status < 300 ? resolve() : reject(new Error(`r2_${xhr.status}`));
    xhr.onerror = () => reject(new Error("network"));
    xhr.send(blob);
  });
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface UploadOptions {
  file: File;
  base: string;
  /** Body for the starting POST (the file's name, size and type are added). */
  startBody: Record<string, unknown>;
  /** Remembers this upload so picking the same file again resumes it. */
  resumeKey: string;
  onProgress: (sentBytes: number) => void;
  onFinishing?: () => void;
}

/** Uploads one file; resolves with the finishing call's response. */
export async function uploadInParts<T = unknown>({
  file,
  base,
  startBody,
  resumeKey,
  onProgress,
  onFinishing,
}: UploadOptions): Promise<T> {
  const key = `${resumeKey}:${file.name}:${file.size}:${file.lastModified}`;
  let plan: Plan | null = null;

  const saved = localStorage.getItem(key);
  if (saved) {
    plan = await api<Plan>(`${base}/${saved}`).catch(() => null);
    if (!plan) localStorage.removeItem(key);
  }
  if (!plan) {
    const started = await api<Omit<Plan, "done">>(base, {
      method: "POST",
      body: JSON.stringify({
        ...startBody,
        fileName: file.name,
        contentType: file.type || undefined,
        size: file.size,
      }),
    });
    plan = { ...started, done: [] };
    localStorage.setItem(key, plan.fileId);
  }

  const { fileId, partSize, partCount } = plan;
  const done = new Set(plan.done);
  const progress = new Map<number, number>();
  for (const n of done)
    progress.set(n, Math.min(partSize, file.size - (n - 1) * partSize));
  const report = () =>
    onProgress([...progress.values()].reduce((a, b) => a + b, 0));
  report();

  const todo = Array.from({ length: partCount }, (_, k) => k + 1).filter(
    (n) => !done.has(n),
  );
  const worker = async () => {
    while (todo.length) {
      // Links last 15 minutes, so ask for a handful at a time.
      const batch = todo.splice(0, 4);
      const { urls } = await api<{
        urls: { partNumber: number; url: string }[];
      }>(`${base}/${fileId}/parts`, {
        method: "POST",
        body: JSON.stringify({ partNumbers: batch }),
      });
      for (const { partNumber, url } of urls) {
        const blob = file.slice(
          (partNumber - 1) * partSize,
          partNumber * partSize,
        );
        for (let attempt = 1; ; attempt++) {
          try {
            await putPart(url, blob, (n) => {
              progress.set(partNumber, n);
              report();
            });
            progress.set(partNumber, blob.size);
            report();
            break;
          } catch (err) {
            if (attempt >= TRIES) throw err;
            await pause(1000 * 2 ** attempt);
          }
        }
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, todo.length || 1) }, worker),
  );

  onFinishing?.();
  try {
    const result = await api<T>(`${base}/${fileId}/complete`, {
      method: "POST",
      body: "{}",
    });
    localStorage.removeItem(key);
    return result;
  } catch (err) {
    // A file the server's check refused can't be resumed; anything else
    // (a dropped connection) can, by picking the same file again.
    if (err instanceof Error && err.message === "bad_file")
      localStorage.removeItem(key);
    throw err;
  }
}
