"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { formatPhone, normalizePhone } from "@/lib/phone";
import { createClient } from "@/lib/supabase/client";

const button =
  "w-full cursor-pointer rounded-md px-4 py-2.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50";
const primary = `${button} bg-forest text-white hover:bg-forest-deep`;
const secondary = `${button} border border-leaf text-leaf hover:bg-moss`;
const input =
  "w-full rounded-md border border-edge bg-field px-3 py-2 text-sm text-ink outline-none focus:border-leaf";
const errorText = "text-sm text-red-700";

type Busy = "passkey" | "send" | "verify" | "email" | null;

// Email is the default way to prove who you are. Set NEXT_PUBLIC_PHONE_SIGN_IN=true
// once an SMS provider is connected in Supabase to offer the texted code first.
const PHONE_FIRST = process.env.NEXT_PUBLIC_PHONE_SIGN_IN === "true";
const FALLBACK = PHONE_FIRST ? "your phone number" : "your email address";

/**
 * Passkeys are the way in. An email address (sign-in link) or a phone number
 * (texted code) is used only to prove who you are the first time, or on a
 * device without your passkey; either way you land on passkey setup.
 */
export function LoginForm() {
  const params = useSearchParams();
  const router = useRouter();
  const nextParam = params.get("next") ?? "/";
  const next = /^\/(?!\/)/.test(nextParam) ? nextParam : "/";
  const setup = `/account/passkey?next=${encodeURIComponent(next)}`;

  const [busy, setBusy] = useState<Busy>(null);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const [method, setMethod] = useState<"phone" | "email">(PHONE_FIRST ? "phone" : "email");

  const [phoneInput, setPhoneInput] = useState("");
  const [phone, setPhone] = useState<string | null>(null); // E.164 once a code is sent
  const [code, setCode] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(
    params.get("error") ? "That link has expired or was already used. Request a new one." : null,
  );

  async function signInWithPasskey() {
    if (!window.PublicKeyCredential) {
      setPasskeyError(
        "This browser does not support passkeys. Try a current version of Safari, Chrome, Edge or Firefox.",
      );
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
          ? `We don't recognise that passkey. If you're new, start with ${FALLBACK} below.`
          : code === "passkey_disabled"
            ? "Passkey sign-in isn't switched on yet. Please contact the studio."
            : `Sign-in was cancelled or didn't complete. Try again, or use ${FALLBACK} below.`,
      );
      return;
    }
    // Full navigation so the server picks up the new session cookies.
    window.location.assign(next);
  }

  async function sendCode(e?: FormEvent) {
    e?.preventDefault();
    const normalized = normalizePhone(phone ?? phoneInput);
    if (!normalized) {
      setPhoneError("Enter a mobile number, like (555) 123-4567, or +44… for other countries.");
      return;
    }
    setBusy("send");
    setPhoneError(null);
    const { error } = await createClient().auth.signInWithOtp({ phone: normalized });
    setBusy(null);
    if (error) {
      const code = "code" in error ? error.code : undefined;
      setPhoneError(
        code === "phone_provider_disabled" || code === "sms_send_failed"
          ? "We can't send texts right now. Use your email address instead."
          : code === "over_sms_send_rate_limit" || error.status === 429
            ? "Too many codes requested. Wait a minute and try again."
            : "We couldn't text that number. Check it and try again.",
      );
      return;
    }
    setPhone(normalized);
    setCode("");
  }

  async function verifyCode(e: FormEvent) {
    e.preventDefault();
    if (!phone) return;
    setBusy("verify");
    setPhoneError(null);
    const { error } = await createClient().auth.verifyOtp({ phone, token: code.trim(), type: "sms" });
    if (error) {
      setBusy(null);
      setPhoneError("That code didn't work. Check it, or send a new one.");
      return;
    }
    // The session cookie is set; refresh so the header shows the signed-in nav.
    router.replace(setup);
    router.refresh();
  }

  async function sendLink(e: FormEvent) {
    e.preventDefault();
    setBusy("email");
    setEmailError(null);
    const { error } = await createClient().auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(setup)}`,
      },
    });
    setBusy(null);
    if (error) setEmailError("We couldn't send the link. Check the address and try again.");
    else setSent(true);
  }

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-lg border border-edge p-5">
        <p className="text-sm text-bark">
          Use the passkey saved on this device: Face ID, Touch ID, Windows Hello, your phone or a
          security key. No password to remember.
        </p>
        <button type="button" onClick={signInWithPasskey} disabled={busy !== null} className={primary}>
          {busy === "passkey" ? "Waiting for your passkey…" : "Sign in with a passkey"}
        </button>
        {passkeyError && (
          <p role="alert" className={errorText}>
            {passkeyError}
          </p>
        )}
      </section>

      <section className="space-y-4 rounded-lg border border-edge p-5">
        <div className="space-y-1">
          <h2 className="font-medium text-ink">New here, or on a new device?</h2>
          <p className="text-sm text-bark">
            Confirm it&apos;s you once, then create a passkey for next time.
          </p>
        </div>

        {method === "phone" ? (
          phone ? (
            <form onSubmit={verifyCode} className="space-y-3">
              <label className="block space-y-1 text-sm text-ink/85">
                <span>
                  Enter the 6-digit code we texted to{" "}
                  <span className="font-medium text-ink">{formatPhone(phone)}</span>
                </span>
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  pattern="\d{6}"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  className={`${input} tracking-[0.4em]`}
                />
              </label>
              {phoneError && (
                <p role="alert" className={errorText}>
                  {phoneError}
                </p>
              )}
              <button type="submit" disabled={busy !== null || code.length !== 6} className={primary}>
                {busy === "verify" ? "Checking…" : "Continue"}
              </button>
              <p className="flex justify-between text-sm text-bark">
                <button
                  type="button"
                  onClick={() => sendCode()}
                  disabled={busy !== null}
                  className="cursor-pointer underline hover:text-ink"
                >
                  Send a new code
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPhone(null);
                    setPhoneError(null);
                  }}
                  className="cursor-pointer underline hover:text-ink"
                >
                  Use a different number
                </button>
              </p>
            </form>
          ) : (
            <form onSubmit={sendCode} className="space-y-3">
              <label className="block space-y-1 text-sm text-ink/85">
                <span>Mobile number</span>
                <input
                  type="tel"
                  required
                  autoComplete="tel"
                  placeholder="(555) 123-4567"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  className={input}
                />
              </label>
              {phoneError && (
                <p role="alert" className={errorText}>
                  {phoneError}
                </p>
              )}
              <button type="submit" disabled={busy !== null} className={primary}>
                {busy === "send" ? "Sending…" : "Text me a code"}
              </button>
              <p className="text-xs text-bark">Message and data rates may apply.</p>
            </form>
          )
        ) : sent ? (
          <p className="text-sm text-ink/85">
            Check <span className="font-medium text-ink">{email}</span> and open the link on this
            device. It takes you straight to creating your passkey.
          </p>
        ) : (
          <form onSubmit={sendLink} className="space-y-3">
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
            {emailError && (
              <p role="alert" className={errorText}>
                {emailError}
              </p>
            )}
            <button type="submit" disabled={busy !== null} className={secondary}>
              {busy === "email" ? "Sending…" : "Email me a sign-in link"}
            </button>
          </form>
        )}

        <button
          type="button"
          onClick={() => setMethod(method === "phone" ? "email" : "phone")}
          className="cursor-pointer text-sm text-bark underline hover:text-ink"
        >
          {method === "phone" ? "Use email instead" : "Use your phone number instead"}
        </button>
      </section>
    </div>
  );
}
