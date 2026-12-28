import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PasskeyManager } from "@/components/passkey-manager";
import { ProfileForm } from "@/components/profile-form";
import { loadAccountProfile } from "@/lib/account/profile";

export const metadata: Metadata = {
  title: "Set up a passkey",
  robots: { index: false },
};

/**
 * Where people land after confirming their phone number or email: finish
 * their details if this is a new account, then create a passkey.
 */
async function Setup() {
  const profile = await loadAccountProfile();
  if (!profile) redirect("/login");

  return (
    <div className="space-y-8">
      {!profile.complete && (
        <section className="space-y-3 rounded-lg border border-edge p-5">
          <h2 className="font-medium text-ink">1. Your details</h2>
          <p className="text-sm text-bark">
            We&apos;ll use your email for booking confirmations, receipts and quotes.
          </p>
          <ProfileForm {...profile} submitLabel="Save and continue" />
        </section>
      )}
      <section className="space-y-3">
        <h2 className="font-medium text-ink">{profile.complete ? "Your passkeys" : "2. Create a passkey"}</h2>
        <PasskeyManager />
      </section>
    </div>
  );
}

export default function PasskeySetupPage() {
  return (
    <div className="mx-auto max-w-md space-y-6">
      <h1 className="text-2xl font-semibold text-ink">Set up your account</h1>
      <Suspense fallback={<p className="text-bark">Loading…</p>}>
        <Setup />
      </Suspense>
    </div>
  );
}
