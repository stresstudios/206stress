"use client";

import { useActionState } from "react";
import { updateProfile, type ProfileState } from "@/app/account/actions";
import { formatPhone } from "@/lib/phone";

interface Props {
  fullName: string;
  email: string;
  phone: string;
  /** True when the phone number is how this account signs in. */
  phoneIsLogin: boolean;
  submitLabel?: string;
}

const input =
  "w-full rounded-md border border-edge bg-field px-3 py-2 text-sm text-ink outline-none focus:border-leaf";

export function ProfileForm({
  fullName,
  email,
  phone,
  phoneIsLogin,
  submitLabel = "Save",
}: Props) {
  const [state, action, pending] = useActionState<ProfileState, FormData>(
    updateProfile,
    {},
  );

  return (
    <form action={action} className="space-y-3">
      <label className="block space-y-1 text-sm text-ink/85">
        <span>Name</span>
        <input
          name="fullName"
          required
          autoComplete="name"
          defaultValue={fullName}
          className={input}
        />
      </label>
      <label className="block space-y-1 text-sm text-ink/85">
        <span>Email</span>
        <input
          name="email"
          type="email"
          required
          autoComplete="email"
          defaultValue={email}
          aria-describedby="email-help"
          className={input}
        />
        <span id="email-help" className="block text-xs text-bark">
          Where we send confirmations, receipts, quotes and reminders.
        </span>
      </label>
      <label className="block space-y-1 text-sm text-ink/85">
        <span>
          Mobile number
          {!phoneIsLogin && <span className="text-bark"> (optional)</span>}
        </span>
        <input
          name="phone"
          type="tel"
          autoComplete="tel"
          defaultValue={formatPhone(phone)}
          readOnly={phoneIsLogin}
          aria-describedby={phoneIsLogin ? "phone-help" : undefined}
          className={`${input} ${phoneIsLogin ? "opacity-60" : ""}`}
        />
        {phoneIsLogin && (
          <span id="phone-help" className="block text-xs text-bark">
            You sign up and recover your account with this number, so it
            can&apos;t be changed here.
          </span>
        )}
      </label>
      {state.error && (
        <p role="alert" className="text-sm text-red-700">
          {state.error}
        </p>
      )}
      {state.ok && (
        <p role="status" className="text-sm text-leaf">
          Saved.
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="cursor-pointer rounded-md bg-forest px-5 py-2.5 text-sm font-medium text-white hover:bg-forest-deep disabled:opacity-50"
      >
        {pending ? "Saving…" : submitLabel}
      </button>
    </form>
  );
}
