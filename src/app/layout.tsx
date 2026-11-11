import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { CategoryToggle } from "@/components/category-toggle";
import { Fern, VineColumn, VineRow } from "@/components/foliage";
import { getSessionUser, isStaff } from "@/lib/auth";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Stress Studios | Book a session",
  description:
    "Recording, mixing and mastering, music videos, reels, podcasts and photo shoots at Stress Studios.",
};

const menuLink = "block py-1 hover:text-forest";

async function AccountLinks() {
  const user = await getSessionUser();
  if (!user) {
    return (
      <Link href="/login" className={menuLink}>
        Sign in
      </Link>
    );
  }
  return (
    <>
      <Link href="/dashboard" className={menuLink}>
        {isStaff(user) ? "Dashboard" : "My bookings"}
      </Link>
      {user.role === "admin" && (
        <Link href="/admin" className={menuLink}>
          Admin
        </Link>
      )}
      <form action="/auth/signout" method="post">
        <button type="submit" className={`${menuLink} uppercase`}>
          Sign out
        </button>
      </form>
    </>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="relative isolate flex min-h-full flex-col font-sans">
        {/* Vines climbing both edges of the page, with ferns in the corners. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
          <VineColumn variant={0} className="absolute inset-y-0 -left-9 sm:left-0" />
          <VineColumn variant={1} className="absolute inset-y-0 -right-9 -scale-x-100 sm:right-0" />
          <Fern seed={3} className="absolute top-72 -left-40 hidden w-72 rotate-[20deg] text-forest/20 lg:block" />
          <Fern seed={9} className="absolute bottom-40 -right-44 hidden w-80 -scale-x-100 text-leaf/20 lg:block" />
        </div>

        {/* No bar and no border: the navigation sits directly on the page. */}
        <header className="mx-auto grid w-full max-w-6xl grid-cols-[1fr_auto_1fr] items-start px-14 pt-7 font-mono text-sm tracking-widest uppercase sm:px-24">
          <details className="group relative justify-self-start">
            <summary className="flex h-8 w-8 list-none items-center justify-center text-3xl leading-none font-light transition-transform group-open:rotate-45 [&::-webkit-details-marker]:hidden">
              <span aria-hidden="true">+</span>
              <span className="sr-only">Menu</span>
            </summary>
            <nav className="absolute top-10 left-0 z-10 min-w-44 bg-white/95 py-2 pr-6 backdrop-blur">
              <Link href="/" className={menuLink}>
                Prices
              </Link>
              <Link href="/book" className={menuLink}>
                Book
              </Link>
              <Suspense fallback={null}>
                <AccountLinks />
              </Suspense>
            </nav>
          </details>

          <Suspense fallback={<div className="h-8" />}>
            <div className="flex h-8 items-center">
              <CategoryToggle />
            </div>
          </Suspense>

          <Link href="/" className="justify-self-end" aria-label="Stress Studios home">
            <Image src="/logo.png" alt="" width={28} height={32} priority />
          </Link>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-14 py-12 sm:px-24">{children}</main>

        <footer className="pb-8 text-center font-mono text-xs tracking-widest text-ink/60 uppercase">
          <VineRow variant={1} className="mb-4" />
          <span className="bg-white px-3">Stress Studios, LLC</span>
        </footer>
      </body>
    </html>
  );
}
