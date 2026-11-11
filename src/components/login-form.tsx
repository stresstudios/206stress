"use client";

import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

const button =
  "w-full cursor-pointer rounded-md px-4 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const input =
  "w-full rounded-md border border-sand bg-white px-3 py-2 text-sm text-ink outline-none focus:border-forest";

/**
 * Passkeys are the way in. Email is used only to prove a new account's
 * address (and to recover an account whose passkey is lost); the emailed
 * link lands on passkey setup rather than straight in the app.
 */
export function LoginForm() {
  const params = useSearchParams();
  const nextParam = params.get("next") ?? "/";
  const next = /^\/(?!\/)/.test(nextParam) ? nextParam : "/";

  const [busy, setBusy] = useState<"passkey" | "email" | null>(null);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [sent, setSent] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(
    params.get("error") ? "That link has expired or was already used. Request a new one." : null,
  );

  async function signInWithPasskey() {
    if (!window.PublicKeyCredential) {
      setPasskeyError("This browser does not support passkeys. Try a current version of Safari, Chrome, Edge or Firefox.");
      return;
    }
    setBusy("passkey");
    setPasskeyError(null);
    const { error } = await createClient().auth.signInWithPasskey();
    if (error) {
      setBusy(null);
      const code = "code" in error ? error.code : undefined;
      setPasskeyError(
        code === "webauthn_credential_not_found"
          ? "We don't recognise that passkey. If you're new, set one up below."
          : code === "passkey_disabled"
            ? "Passkey sign-in isn't switched on yet. Please contact the studio."
            : "Sign-in was cancelled or didn't complete. Try again, or set up a passkey below.",
      );
      return;
    }
    // Full navigation so the server picks up the new session cookies.
    window.location.assign(next);
  }

  async function sendLink(e: FormEvent) {
    e.preventDefault();
    setBusy("email");
    setEmailError(null);
    const setup = `/account/passkey?next=${encodeURIComponent(next)}`;
    const { error } = await createClient().auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(setup)}`,
        data: name ? { full_name: name } : undefined,
      },
    });
    setBusy(null);
    if (error) setEmailError("We couldn't send the link. Check the address and try again.");
    else setSent(true);
  }

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-xl border border-sand bg-white p-5">
        <p className="text-sm text-bark">
          Use the passkey saved on this device: Face ID, Touch ID, Windows Hello, your phone or a
          security key. No password to remember.
        </p>
        <button
          type="button"
          onClick={signInWithPasskey}
          disabled={busy !== null}
          className={`${button} bg-forest text-white hover:bg-forest-deep`}
        >
          {busy === "passkey" ? "Waiting for your passkey…" : "Sign in with a passkey"}
        </button>
        {passkeyError && (
          <p role="alert" className="text-sm text-red-700">
            {passkeyError}
          </p>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-sand bg-white p-5">
        <h2 className="text-lg font-semibold text-ink">New here, or on a new device?</h2>
        {sent ? (
          <p className="text-sm text-ink/85">
            Check <span className="font-medium text-ink">{email}</span> and open the link on this
            device. It takes you straight to creating your passkey.
          </p>
        ) : (
          <form onSubmit={sendLink} className="space-y-3">
            <p className="text-sm text-bark">
              We&apos;ll email you a one-time link to confirm it&apos;s you, then you&apos;ll create
              a passkey for next time.
            </p>
            <label className="block space-y-1 text-sm text-ink/85">
              <span>Email</span>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={input}
              />
            </label>
            <label className="block space-y-1 text-sm text-ink/85">
              <span>
                Name <span className="text-bark">(new accounts)</span>
              </span>
              <input
                type="text"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={input}
              />
            </label>
            {emailError && (
              <p role="alert" className="text-sm text-red-700">
                {emailError}
              </p>
            )}
            <button
              type="submit"
              disabled={busy !== null}
              className={`${button} border border-forest text-forest hover:bg-moss`}
            >
              {busy === "email" ? "Sending…" : "Email me a setup link"}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
