import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PasskeyManager } from "@/components/passkey-manager";
import { ProfileForm } from "@/components/profile-form";
import { loadAccountProfile } from "@/lib/account/profile";

export const metadata: Metadata = {
  title: "Account",
  robots: { index: false },
};

async function Account() {
  const profile = await loadAccountProfile();
  if (!profile) redirect("/login?next=/account");

  return (
    <div className="space-y-8">
      <section className="space-y-3 rounded-lg border border-edge p-5">
        <h2 className="font-medium text-ink">Your details</h2>
        <ProfileForm {...profile} />
      </section>

      <section className="space-y-3">
        <h2 className="font-medium text-ink">Passkeys</h2>
        <PasskeyManager showContinue={false} />
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <Link href="/dashboard" className="text-bark underline hover:text-ink">
          My bookings
        </Link>
        <form action="/auth/signout" method="post">
          <button type="submit" className="cursor-pointer text-bark underline hover:text-ink">
            Sign out
          </button>
        </form>
      </section>
    </div>
  );
}

export default function AccountPage() {
  return (
    <div className="mx-auto max-w-md space-y-6">
      <h1 className="text-2xl font-semibold text-ink">Your account</h1>
      <Suspense fallback={<p className="text-bark">Loading…</p>}>
        <Account />
      </Suspense>
    </div>
  );
}
