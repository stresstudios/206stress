import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import {
  CalendarConnections,
  CalendarNotice,
} from "@/components/calendar-connections";
import { PasskeyManager } from "@/components/passkey-manager";
import { ProfileForm } from "@/components/profile-form";
import { SignInMethods } from "@/components/sign-in-methods";
import { loadAccountProfile } from "@/lib/account/profile";
import { getSessionUser } from "@/lib/auth";
import { setPromoOptOut } from "./actions";
import { PageLoader } from "@/components/spinning-logo";

export const metadata: Metadata = {
  title: "Account",
  robots: { index: false },
};

const SIGNIN_MESSAGES: Record<string, string> = {
  email: "Email confirmed.",
  google: "Google connected. You can now sign in with it.",
};

const AUTH_ERRORS: Record<string, string> = {
  identity_already_exists:
    "That Google account is already used by another Stress Studios account.",
  manual_linking_disabled:
    "Connecting Google to an existing account isn't switched on yet. Please contact the studio.",
};

async function Account({
  searchParams,
}: {
  searchParams: PageProps<"/account">["searchParams"];
}) {
  const [profile, user, params] = await Promise.all([
    loadAccountProfile(),
    getSessionUser(),
    searchParams,
  ]);
  if (!profile || !user) redirect("/login?next=/account");
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;
  const signin = one(params.signin);
  const authError = one(params.auth_error);
  const promo = one(params.promo);

  return (
    <div className="space-y-8">
      <CalendarNotice status={one(params.calendar)} />
      <section className="space-y-3 rounded-lg border border-edge p-5">
        <h2 className="font-medium text-ink">Your details</h2>
        <ProfileForm {...profile} />
      </section>

      <section
        id="promotion"
        className="space-y-3 rounded-lg border border-edge p-5"
      >
        <h2 className="font-medium text-ink">Promotion</h2>
        <p className="text-sm text-bark">
          Unless you tick this box, Stress Studios may use your work, name and
          images from your sessions to promote the studio (for example on our
          website and social media). See section 5 of the{" "}
          <Link href="/terms#5-content" className="text-leaf underline">
            Terms
          </Link>
          .
        </p>
        <form action={setPromoOptOut} className="space-y-3">
          <label className="flex items-start gap-2 text-sm text-ink">
            <input
              type="checkbox"
              name="promoOptOut"
              defaultChecked={user.promoOptOut}
              className="mt-0.5 h-4 w-4 accent-forest"
            />
            Don&apos;t use my work, name or images to promote Stress Studios
          </label>
          <div className="flex items-center gap-3">
            <button className="cursor-pointer rounded-md bg-forest px-4 py-2 text-sm font-medium text-white hover:bg-forest-deep">
              Save
            </button>
            {promo === "saved" && (
              <span role="status" className="text-sm text-leaf">
                Saved.
              </span>
            )}
            {promo === "error" && (
              <span role="alert" className="text-sm text-red-700">
                Couldn&apos;t save. Try again.
              </span>
            )}
          </div>
        </form>
      </section>

      <section id="sign-in" className="space-y-3">
        <h2 className="font-medium text-ink">Sign-in methods</h2>
        <p className="text-sm text-bark">
          Any of these gets you into your account. Add more than one so
          you&apos;re never locked out.
        </p>
        {signin && SIGNIN_MESSAGES[signin] && (
          <p role="status" className="text-sm text-leaf">
            {SIGNIN_MESSAGES[signin]}
          </p>
        )}
        {authError && (
          <p role="alert" className="text-sm text-red-700">
            {AUTH_ERRORS[authError] ?? "That didn't work. Please try again."}
          </p>
        )}
        <SignInMethods email={profile.loginEmail} />
      </section>

      <section className="space-y-3">
        <h2 className="font-medium text-ink">Passkeys</h2>
        <PasskeyManager showContinue={false} />
      </section>

      <section id="calendars" className="space-y-3">
        <h2 className="font-medium text-ink">Google Calendars</h2>
        <CalendarConnections user={user} returnPath="/account" />
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <Link href="/dashboard" className="text-bark underline hover:text-ink">
          My bookings
        </Link>
        <form action="/auth/signout" method="post">
          <button
            type="submit"
            className="cursor-pointer text-bark underline hover:text-ink"
          >
            Sign out
          </button>
        </form>
      </section>
    </div>
  );
}

export default function AccountPage({ searchParams }: PageProps<"/account">) {
  return (
    <div className="mx-auto max-w-md space-y-6">
      <h1 className="text-2xl font-semibold text-ink">Your account</h1>
      <Suspense fallback={<PageLoader />}>
        <Account searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
