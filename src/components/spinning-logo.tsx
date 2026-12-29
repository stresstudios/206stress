/**
 * The studio's spinning "S". A short looping video (far smaller than the
 * original GIF), drawn with `multiply` so its white background disappears
 * into the page. Visitors who ask for reduced motion get a still frame.
 */
export function SpinningLogo({ className = "" }: { className?: string }) {
  return (
    <span
      className={`relative block aspect-square ${className}`}
      aria-hidden="true"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/stress-spin-still.webp"
        alt=""
        className="absolute inset-0 hidden h-full w-full mix-blend-multiply motion-reduce:block"
      />
      <video
        src="/stress-spin.mp4"
        poster="/stress-spin-still.webp"
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        disablePictureInPicture
        className="absolute inset-0 h-full w-full mix-blend-multiply motion-reduce:hidden"
      />
    </span>
  );
}

/** Faint spinning logo fixed behind every page. */
export function LogoBackdrop() {
  return (
    <div className="pointer-events-none fixed inset-0 -z-10 flex items-center justify-center">
      <SpinningLogo className="w-[min(72vmin,560px)] opacity-[0.07]" />
    </div>
  );
}

/**
 * Loading screen shown while a page's content loads. It fades in after a
 * short delay, so pages that load quickly don't flash it.
 */
export function PageLoader() {
  return (
    <div
      role="status"
      className="page-loader fixed inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-white"
    >
      <SpinningLogo className="w-28" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}

/** Small inline version, for one part of a page that is still loading. */
export function InlineLoader({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-3 text-sm text-bark">
      <SpinningLogo className="w-10" />
      <span>{label}</span>
    </div>
  );
}
