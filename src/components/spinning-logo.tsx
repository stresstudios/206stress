"use client";

import { useEffect, useRef } from "react";

/**
 * The studio's spinning "S". A still of the logo shows first; a short
 * looping video (drawn with `multiply` so its white background disappears
 * into the page) takes its place only once it is actually playing. So when
 * the video can't play (the visitor asks for reduced motion, a phone is in
 * low power mode, or it hasn't loaded yet), the still stays instead of a
 * frozen frame or an empty box.
 */
export function SpinningLogo({ className = "" }: { className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const v = video.current;
    const b = box.current;
    if (!v || !b) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const show = () => (b.dataset.playing = "1");
    const hide = () => delete b.dataset.playing;
    const start = () => {
      if (reduce.matches) {
        v.pause();
        hide();
      } else {
        // Rejected in low power mode and similar; the still simply stays.
        v.play().catch(hide);
      }
    };
    v.addEventListener("playing", show);
    v.addEventListener("pause", hide);
    reduce.addEventListener("change", start);
    start();
    return () => {
      v.removeEventListener("playing", show);
      v.removeEventListener("pause", hide);
      reduce.removeEventListener("change", start);
    };
  }, []);

  return (
    <span
      ref={box}
      className={`group relative block aspect-square ${className}`}
      aria-hidden="true"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/stress-logo-still.webp"
        alt=""
        className="absolute inset-0 h-full w-full mix-blend-multiply group-data-[playing]:invisible"
      />
      <video
        ref={video}
        src="/stress-spin.mp4"
        muted
        loop
        playsInline
        preload="auto"
        disablePictureInPicture
        className="invisible absolute inset-0 h-full w-full mix-blend-multiply group-data-[playing]:visible"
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
