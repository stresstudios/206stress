import type { Metadata } from "next";
import { Fraunces, Geist, Geist_Mono } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { Fern, TreeLine } from "@/components/foliage";
import { getSessionUser, isStaff } from "@/lib/auth";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Stress Studios | Book a session",
  description:
    "Recording, mixing and mastering, music videos, reels, podcasts and photo shoots at Stress Studios.",
};

async function AccountNav() {
  const user = await getSessionUser();
  if (!user) {
    return (
      <Link href="/login" className="hover:text-forest">
        Sign in
      </Link>
    );
  }
  return (
    <>
      <Link href="/dashboard" className="hover:text-forest">
        {isStaff(user) ? "Dashboard" : "My bookings"}
      </Link>
      {user.role === "admin" && (
        <Link href="/admin" className="hover:text-forest">
          Admin
        </Link>
      )}
      <form action="/auth/signout" method="post">
        <button type="submit" className="cursor-pointer hover:text-forest">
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
      className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} h-full antialiased`}
    >
      <body className="relative isolate flex min-h-full flex-col font-sans">
        {/* Ferns growing in from the page edges, behind the content. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
          <Fern seed={3} className="absolute top-40 -left-16 hidden w-72 rotate-[18deg] text-forest/15 lg:block" />
          <Fern seed={9} className="absolute top-[38rem] -right-20 hidden w-80 -scale-x-100 rotate-[12deg] text-leaf/15 lg:block" />
        </div>

        <header className="border-b border-sand bg-white/80 backdrop-blur">
          <nav className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 text-sm text-bark">
            <Link href="/" className="flex items-center gap-2.5 text-ink">
              <Image src="/logo.png" alt="" width={31} height={36} priority />
              <span className="font-semibold tracking-[0.18em]">STRESS STUDIOS</span>
            </Link>
            <div className="flex items-center gap-5">
              <Link href="/book" className="hover:text-forest">
                Book
              </Link>
              <Suspense fallback={null}>
                <AccountNav />
              </Suspense>
            </div>
          </nav>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10">{children}</main>

        <footer className="mt-10">
          <TreeLine back="fill-forest/60" front="fill-ink" className="h-24 sm:h-32" />
          <div className="bg-ink px-4 pt-4 pb-8 text-center text-xs text-cream/70">
            <Image src="/logo-white.png" alt="" width={26} height={30} className="mx-auto mb-3 opacity-90" />
            Stress Studios, LLC
          </div>
        </footer>
      </body>
    </html>
  );
}
