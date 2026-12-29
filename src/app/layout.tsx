import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { getSessionUser, isStaff } from "@/lib/auth";
import "./globals.css";
import { LogoBackdrop } from "@/components/spinning-logo";
import { AdSense } from "@/components/adsense";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const description =
  "Recording, mixing and mastering, music videos, reels, podcasts and photo shoots at Stress Studios.";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL || "https://madebystress.com"),
  title: {
    default: "Stress Studios | Book a session",
    template: "%s | Stress Studios",
  },
  description,
  openGraph: {
    type: "website",
    siteName: "Stress Studios",
    title: "Stress Studios | Book a session",
    description,
    images: ["/logo.png"],
  },
};

async function AccountNav() {
  const user = await getSessionUser();
  if (!user) {
    return (
      <Link href="/login" className="hover:text-ink">
        Sign in
      </Link>
    );
  }
  return (
    <>
      <Link href="/dashboard" className="hover:text-ink">
        {isStaff(user) ? "Dashboard" : "My bookings"}
      </Link>
      {user.distroAccess && (
        <Link href="/distro" className="hover:text-ink">
          Distro
        </Link>
      )}
      <Link href="/account" className="hover:text-ink">
        Account
      </Link>
      {isStaff(user) && (
        <Link href="/admin" className="hover:text-ink">
          Admin
        </Link>
      )}
      <form action="/auth/signout" method="post">
        <button type="submit" className="cursor-pointer hover:text-ink">
          Sign out
        </button>
      </form>
    </>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col font-sans">
        <LogoBackdrop />
        <Suspense fallback={null}>
          <AdSense />
        </Suspense>
        <header className="border-b border-edge">
          <nav className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 text-sm text-bark">
            <Link
              href="/"
              className="flex items-center gap-3 font-semibold tracking-wide text-ink"
            >
              <Image src="/logo.png" alt="" width={28} height={32} priority />
              STRESS STUDIOS
            </Link>
            <div className="flex items-center gap-5">
              <Link href="/book" className="hover:text-ink">
                Book
              </Link>
              <Suspense fallback={null}>
                <AccountNav />
              </Suspense>
            </div>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10">
          {children}
        </main>
        <footer className="border-t border-edge px-4 py-6 text-center text-xs text-bark">
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
            <span>Stress Studios, LLC</span>
            <Link href="/privacy" className="hover:text-ink">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-ink">
              Terms
            </Link>
            <a href="mailto:info@madebystress.com" className="hover:text-ink">
              info@madebystress.com
            </a>
          </div>
        </footer>
      </body>
    </html>
  );
}
