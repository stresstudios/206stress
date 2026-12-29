import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PasskeyManager } from "@/components/passkey-manager";
import { ProfileForm } from "@/components/profile-form";
import { loadAccountProfile } from "@/lib/account/profile";
import { createClient } from "@/lib/supabase/server";
import { PageLoader } from "@/components/spinning-logo";

export const metadata: Metadata = {
  title: "Set up a passkey",
  robots: { index: false },
};

/**
 * Where people land after signing in with Google or a code: finish their
 * details if this is a new account, then create a passkey. Anyone who
 * already has a passkey goes straight on.
 */
async function Setup({ searchParams }: PageProps<"/account/passkey">) {
  const profile = await loadAccountProfile();
  if (!profile) redirect("/login");

  // Returning with a passkey already on the account: nothing to set up, so
  // go straight on (to the dashboard unless they were headed elsewhere).
  if (profile.complete) {
    const supabase = await createClient();
    const { data: passkeys } = await supabase.auth.passkey.list();
    if (passkeys?.length) {
      const raw = String((await searchParams).next ?? "");
      const next = /^\/(?!\/)/.test(raw) && raw !== "/" ? raw : "/dashboard";
      redirect(next);
    }
  }

  return (
    <div className="space-y-8">
      {!profile.complete && (
        <section className="space-y-3 rounded-lg border border-edge p-5">
          <h2 className="font-medium text-ink">1. Your details</h2>
          <p className="text-sm text-bark">
            We&apos;ll use your email for booking confirmations, receipts and
            quotes.
          </p>
          <ProfileForm {...profile} submitLabel="Save and continue" />
        </section>
      )}
      <section className="space-y-3">
        <h2 className="font-medium text-ink">
          {profile.complete ? "Your passkeys" : "2. Create a passkey"}
        </h2>
        <PasskeyManager />
      </section>
    </div>
  );
}

export default function PasskeySetupPage(props: PageProps<"/account/passkey">) {
  return (
    <div className="mx-auto max-w-md space-y-6">
      <h1 className="text-2xl font-semibold text-ink">Set up your account</h1>
      <Suspense fallback={<PageLoader />}>
        <Setup {...props} />
      </Suspense>
    </div>
  );
}
