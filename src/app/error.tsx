"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;

  return (
    <div className="max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold text-ink">Something went wrong</h1>
      <p className="text-bark">
        This page didn&apos;t load. Try again, and if it keeps happening, let us know at the studio.
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={() => retry()}
          className="cursor-pointer rounded-md bg-forest px-5 py-2.5 text-sm font-medium text-white hover:bg-forest-deep"
        >
          Try again
        </button>
        <Link href="/" className="text-sm text-leaf underline-offset-4 hover:underline">
          Back to home
        </Link>
      </div>
      {digest && <p className="text-xs text-bark">Reference: {digest}</p>}
    </div>
  );
}
