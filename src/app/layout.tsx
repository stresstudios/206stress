import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { Suspense } from "react";
import { getSessionUser, isStaff } from "@/lib/auth";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Stress Studios | Book a session",
  description: "Book studio time at Stress Studios.",
};

async function AccountNav() {
  const user = await getSessionUser();
  if (!user) {
    return (
      <Link href="/login" className="hover:text-white">
        Sign in
      </Link>
    );
  }
  return (
    <>
      <Link href="/dashboard" className="hover:text-white">
        {isStaff(user) ? "Dashboard" : "My bookings"}
      </Link>
      {user.role === "admin" && (
        <Link href="/admin" className="hover:text-white">
          Admin
        </Link>
      )}
      <form action="/auth/signout" method="post">
        <button type="submit" className="cursor-pointer hover:text-white">
          Sign out
        </button>
      </form>
    </>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">
        <header className="border-b border-neutral-800">
          <nav className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4 text-sm text-neutral-400">
            <Link href="/" className="font-semibold tracking-wide text-white">
              STRESS STUDIOS
            </Link>
            <div className="flex items-center gap-5">
              <Link href="/book" className="hover:text-white">
                Book
              </Link>
              <Suspense fallback={null}>
                <AccountNav />
              </Suspense>
            </div>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10">{children}</main>
        <footer className="border-t border-neutral-800 px-4 py-6 text-center text-xs text-neutral-500">
          Stress Studios, LLC
        </footer>
      </body>
    </html>
  );
}
