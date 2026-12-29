"use client";

import { usePathname } from "next/navigation";
import Script from "next/script";

/** Google AdSense publisher ID (public; it appears in every page that shows ads). */
export const ADSENSE_CLIENT = "ca-pub-4627205480148462";

// Signed-in and payment pages never load ads.
const PRIVATE = [
  "/admin",
  "/dashboard",
  "/account",
  "/distro",
  "/pay",
  "/login",
  "/auth",
];

/**
 * Loads Google AdSense on public pages only. Once loaded it stays for the
 * rest of the visit (scripts run once per page load), so the same paths are
 * also excluded in the AdSense dashboard.
 */
export function AdSense() {
  const path = usePathname();
  if (PRIVATE.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  return (
    <Script
      id="adsense"
      async
      src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`}
      crossOrigin="anonymous"
      strategy="afterInteractive"
    />
  );
}
