"use client";

import "./globals.css";

// Replaces the root layout when that layout itself fails, so it brings its own
// <html>, <body> and styles.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center px-4 font-sans">
        <title>Something went wrong | Stress Studios</title>
        <div className="max-w-md space-y-4 text-center">
          <p className="text-sm font-semibold tracking-wide text-ink">STRESS STUDIOS</p>
          <h1 className="text-2xl font-semibold text-ink">Something went wrong</h1>
          <p className="text-bark">The site didn&apos;t load. Please try again in a moment.</p>
          <button
            type="button"
            onClick={() => retry()}
            className="cursor-pointer rounded-md bg-forest px-5 py-2.5 text-sm font-medium text-white hover:bg-forest-deep"
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
