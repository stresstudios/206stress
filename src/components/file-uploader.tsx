"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { uploadInParts } from "@/lib/multipart-upload";
import type { FileKind } from "@/lib/types";

interface Props {
  bookingId: string;
  /** The kinds this person may upload; the first is the default. */
  kinds: { kind: FileKind; label: string }[];
  /** Largest file, in bytes. */
  maxBytes: number;
  buttonClass: string;
}

interface Job {
  name: string;
  size: number;
  sent: number;
  state: "starting" | "uploading" | "finishing" | "done" | "failed";
  error?: string;
}

const ERRORS: Record<string, string> = {
  storage_full:
    "Storage is full right now. Ask the studio to clear some space, then try again.",
  too_large:
    "That file is too big to upload here. Paste a link to it below instead (Google Drive, Dropbox, WeTransfer).",
  not_allowed: "You can't upload files to this booking.",
  not_configured: "File uploads aren't set up yet.",
  unauthenticated: "Your sign-in expired. Sign in again, then retry.",
  bad_origin:
    "The upload was blocked as coming from another site. Reload this page and try again.",
};

/**
 * Uploads files straight from the browser to R2 in parts, using links the
 * site signs a few at a time. Failed parts are retried, and an upload cut
 * off part way (closed tab, lost connection) resumes when the same file is
 * picked again.
 */
export function FileUploader({
  bookingId,
  kinds,
  maxBytes,
  buttonClass,
}: Props) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<FileKind>(kinds[0].kind);
  const [jobs, setJobs] = useState<Job[]>([]);
  const busy = jobs.some((j) => j.state !== "done" && j.state !== "failed");

  const update = (i: number, patch: Partial<Job>) =>
    setJobs((js) => js.map((j, n) => (n === i ? { ...j, ...patch } : j)));

  async function uploadOne(file: File, i: number, as: FileKind) {
    update(i, { state: "uploading" });
    await uploadInParts({
      file,
      base: "/api/files/uploads",
      startBody: { bookingId, kind: as },
      resumeKey: `upload:${bookingId}:${as}`,
      onProgress: (sent) => update(i, { sent }),
      onFinishing: () => update(i, { state: "finishing" }),
    });
    update(i, { state: "done", sent: file.size });
  }

  async function start(files: FileList | null) {
    if (!files?.length) return;
    const list = [...files];
    const first = jobs.length;
    setJobs((js) => [
      ...js,
      ...list.map((f) => ({
        name: f.name,
        size: f.size,
        sent: 0,
        state: "starting" as const,
      })),
    ]);
    const as = kind;
    for (const [n, file] of list.entries()) {
      const i = first + n;
      if (file.size === 0) {
        update(i, { state: "failed", error: "That file is empty." });
        continue;
      }
      if (file.size > maxBytes) {
        update(i, { state: "failed", error: ERRORS.too_large });
        continue;
      }
      try {
        await uploadOne(file, i, as);
      } catch (err) {
        const code = err instanceof Error ? err.message : "";
        update(i, {
          state: "failed",
          error:
            ERRORS[code] ??
            `The upload stopped (${code || "unknown error"}). Pick the same file again to carry on from where it left off.`,
        });
      }
    }
    if (input.current) input.current.value = "";
    router.refresh();
  }

  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {kinds.length > 1 && (
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as FileKind)}
            disabled={busy}
            aria-label="Kind of file"
            className="rounded-md border border-edge bg-field px-2 py-1 text-ink"
          >
            {kinds.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </select>
        )}
        <label
          className={`${buttonClass} ${busy ? "pointer-events-none opacity-50" : ""}`}
        >
          {busy ? "Uploading…" : "Choose files"}
          <input
            ref={input}
            type="file"
            multiple
            className="sr-only"
            disabled={busy}
            onChange={(e) => start(e.target.files)}
          />
        </label>
        <span className="text-bark">
          Up to {(maxBytes / 1e9).toFixed(0)} GB each. Keep this page open while
          it uploads.
        </span>
      </div>
      {jobs.length > 0 && (
        <ul className="space-y-1" aria-live="polite">
          {jobs.map((j, i) => {
            const pct = j.size ? Math.floor((j.sent / j.size) * 100) : 0;
            return (
              <li key={i} className="space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="truncate text-ink/85">{j.name}</span>
                  <span
                    className={
                      j.state === "failed" ? "text-red-700" : "text-bark"
                    }
                  >
                    {j.state === "done"
                      ? "Uploaded"
                      : j.state === "failed"
                        ? "Failed"
                        : j.state === "finishing"
                          ? "Finishing…"
                          : `${pct}%`}
                  </span>
                </div>
                {j.state !== "failed" && j.state !== "done" && (
                  <div className="h-1.5 overflow-hidden rounded bg-edge">
                    <div
                      className="h-full bg-leaf transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
                {j.error && <p className="text-red-700">{j.error}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
