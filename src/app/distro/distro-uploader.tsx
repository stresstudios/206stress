"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  checkFile,
  HEAD_BYTES,
  MAX_ARTWORK_BYTES,
  MAX_AUDIO_BYTES,
} from "@/lib/distro/file-check";
import { uploadInParts } from "@/lib/multipart-upload";

const ERRORS: Record<string, string> = {
  storage_full:
    "Storage is full right now. Let the studio know, then try again.",
  too_large: "That file is too big.",
  not_allowed: "This release can't be changed right now.",
  audio_type: "Upload a .wav or .flac file.",
  artwork_type: "Upload a .jpg or .png file.",
  unauthenticated: "Your sign-in expired. Sign in again, then retry.",
  not_configured: "Uploads aren't set up yet.",
};

interface Props {
  releaseId: string;
  trackId?: string;
  kind: "audio" | "artwork";
  /** There's already a file here (the new one replaces it). */
  replacing: boolean;
}

/**
 * One file slot: a track's audio or the cover art. The file is checked in
 * the browser first (format, bit depth, sample rate, size), then uploaded
 * straight to storage, where the server checks it again.
 */
export function DistroUploader({ releaseId, trackId, kind, replacing }: Props) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<
    | { s: "idle" }
    | { s: "checking" }
    | { s: "uploading"; pct: number; name: string }
    | { s: "finishing"; name: string }
    | { s: "done"; name: string }
    | { s: "failed"; error: string }
  >({ s: "idle" });
  const busy =
    state.s === "checking" ||
    state.s === "uploading" ||
    state.s === "finishing";

  async function pick(file: File | undefined) {
    if (!file) return;
    if (input.current) input.current.value = "";
    if (file.size > (kind === "audio" ? MAX_AUDIO_BYTES : MAX_ARTWORK_BYTES)) {
      setState({ s: "failed", error: ERRORS.too_large });
      return;
    }
    setState({ s: "checking" });
    const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
    const check = checkFile(kind, head);
    if (!check.ok) {
      setState({ s: "failed", error: check.error });
      return;
    }
    try {
      setState({ s: "uploading", pct: 0, name: file.name });
      await uploadInParts({
        file,
        base: "/api/distro/uploads",
        startBody: { releaseId, trackId, kind },
        resumeKey: `distro:${releaseId}:${trackId ?? "art"}`,
        onProgress: (sent) =>
          setState({
            s: "uploading",
            pct: Math.floor((sent / file.size) * 100),
            name: file.name,
          }),
        onFinishing: () => setState({ s: "finishing", name: file.name }),
      });
      setState({ s: "done", name: file.name });
      router.refresh();
    } catch (err) {
      const e = err as Error & { detail?: string };
      setState({
        s: "failed",
        error:
          e.detail ??
          ERRORS[e.message] ??
          `The upload stopped (${e.message || "unknown error"}). Pick the same file again to carry on.`,
      });
    }
  }

  const accept =
    kind === "audio"
      ? ".wav,.flac,audio/wav,audio/flac,audio/x-wav"
      : ".jpg,.jpeg,.png,image/jpeg,image/png";
  return (
    <div className="space-y-1.5 text-sm">
      <label
        className={`inline-block cursor-pointer rounded-md border border-leaf px-3 py-1.5 text-leaf hover:bg-moss ${busy ? "pointer-events-none opacity-50" : ""}`}
      >
        {busy
          ? state.s === "checking"
            ? "Checking…"
            : "Uploading…"
          : replacing
            ? kind === "audio"
              ? "Replace audio"
              : "Replace cover art"
            : kind === "audio"
              ? "Upload audio"
              : "Upload cover art"}
        <input
          ref={input}
          type="file"
          accept={accept}
          className="sr-only"
          disabled={busy}
          onChange={(e) => pick(e.target.files?.[0])}
        />
      </label>
      <div aria-live="polite">
        {state.s === "uploading" && (
          <div className="space-y-1">
            <div className="flex justify-between gap-2 text-bark">
              <span className="truncate">{state.name}</span>
              <span>{state.pct}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded bg-edge/30">
              <div
                className="h-full bg-leaf transition-all"
                style={{ width: `${state.pct}%` }}
              />
            </div>
            <p className="text-xs text-bark">
              Keep this page open while it uploads.
            </p>
          </div>
        )}
        {state.s === "finishing" && (
          <p className="text-bark">Checking the file…</p>
        )}
        {state.s === "done" && (
          <p className="text-leaf">Uploaded and checked: {state.name}</p>
        )}
        {state.s === "failed" && (
          <p role="alert" className="text-red-700">
            {state.error}
          </p>
        )}
      </div>
    </div>
  );
}
