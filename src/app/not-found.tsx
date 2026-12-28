import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold text-ink">Page not found</h1>
      <p className="text-bark">That page doesn&apos;t exist, or the link has expired.</p>
      <div className="flex flex-wrap items-center gap-4">
        <Link
          href="/book"
          className="inline-block rounded-md bg-forest px-5 py-2.5 text-sm font-medium text-white hover:bg-forest-deep"
        >
          Book a session
        </Link>
        <Link href="/" className="text-sm text-leaf underline-offset-4 hover:underline">
          Back to home
        </Link>
      </div>
    </div>
  );
}
