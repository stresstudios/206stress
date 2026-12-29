"use client";

import Link from "next/link";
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
const tab = "flex-1 cursor-pointer rounded-md px-3 py-1.5 text-sm";

type Busy = "passkey" | "google" | "send" | "verify" | null;
type Method = "email" | "phone";

const LINK_ERRORS: Record<string, string> = {
  link_invalid:
    "That link has expired or was already used. Request a new code.",
  access_denied: "Google sign-in was cancelled.",
};

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error && "code" in error
    ? String(error.code)
    : undefined;
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="h-4 w-4">
      <path
        fill="#EA4335"
        d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6C12.3 13.6 17.6 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"
      />
      <path
        fill="#FBBC05"
        d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.8-6z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.4 0-11.7-4.1-13.6-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z"
      />
    </svg>
  );
}

/**
 * Four ways in: a passkey saved on this device, Google, or a one-time code
 * sent by email or text. Anyone who signs in without a passkey lands on
 * account setup, where they can create one for next time.
 */
export function LoginForm() {
  const params = useSearchParams();
  const router = useRouter();
  const nextParam = params.get("next") ?? "/";
  const next = /^\/(?!\/)/.test(nextParam) ? nextParam : "/";
  const setup = `/account/passkey?next=${encodeURIComponent(next)}`;
  const callback = () =>
    `${window.location.origin}/auth/callback?next=${encodeURIComponent(setup)}`;

  const linkError = params.get("error");
  const [busy, setBusy] = useState<Busy>(null);
  const [topError, setTopError] = useState<string | null>(
    linkError
      ? (LINK_ERRORS[linkError] ?? "Sign-in didn't complete. Please try again.")
      : null,
  );
  const [method, setMethod] = useState<Method>("email");
  const [value, setValue] = useState(""); // email or phone as typed
  const [sentTo, setSentTo] = useState<string | null>(null); // email, or E.164 phone
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);

  async function signInWithPasskey() {
    if (!window.PublicKeyCredential) {
      setTopError(
        "This browser does not support passkeys. Try a current version of Safari, Chrome, Edge or Firefox.",
      );
      return;
    }
    setBusy("passkey");
    setTopError(null);
    const { error } = await createClient().auth.signInWithPasskey();
    if (error) {
      setBusy(null);
      const c = errorCode(error);
      setTopError(
        c === "webauthn_credential_not_found"
          ? "We don't recognise that passkey. If you're new, continue with Google or a code below."
          : c === "passkey_disabled"
            ? "Passkey sign-in isn't switched on yet. Use Google or a code below."
            : "Sign-in was cancelled or didn't complete. Try again, or use another option below.",
      );
      return;
    }
    // Full navigation so the server picks up the new session cookies.
    window.location.assign(next);
  }

  async function signInWithGoogle() {
    setBusy("google");
    setTopError(null);
    const { error } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callback() },
    });
    if (error) {
      setBusy(null);
      setTopError(
        errorCode(error) === "provider_disabled" ||
          /not enabled/i.test(error.message)
          ? "Google sign-in isn't switched on yet. Use a code below."
          : "Couldn't start Google sign-in. Try again.",
      );
    }
    // On success the browser is on its way to Google.
  }

  function switchMethod(m: Method) {
    setMethod(m);
    setValue("");
    setSentTo(null);
    setCode("");
    setCodeError(null);
  }

  async function sendCode(e?: FormEvent) {
    e?.preventDefault();
    setCodeError(null);
    const supabase = createClient();
    if (method === "email") {
      const email = (sentTo ?? value).trim().toLowerCase();
      setBusy("send");
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: callback() },
      });
      setBusy(null);
      if (error) {
        setCodeError(
          error.status === 429
            ? "Too many codes requested. Wait a minute and try again."
            : "We couldn't send a code to that address. Check it and try again.",
        );
        return;
      }
      setSentTo(email);
    } else {
      const phone = normalizePhone(sentTo ?? value);
      if (!phone) {
        setCodeError(
          "Enter a mobile number, like (555) 123-4567, or +44… for other countries.",
        );
        return;
      }
      setBusy("send");
      const { error } = await supabase.auth.signInWithOtp({ phone });
      setBusy(null);
      if (error) {
        const c = errorCode(error);
        setCodeError(
          c === "phone_provider_disabled" || c === "sms_send_failed"
            ? "We can't send texts right now. Use email or Google instead."
            : c === "over_sms_send_rate_limit" || error.status === 429
              ? "Too many codes requested. Wait a minute and try again."
              : "We couldn't text that number. Check it and try again.",
        );
        return;
      }
      setSentTo(phone);
    }
    setCode("");
  }

  async function verifyCode(e: FormEvent) {
    e.preventDefault();
    if (!sentTo) return;
    setBusy("verify");
    setCodeError(null);
    const supabase = createClient();
    const token = code.trim();
    const { error } =
      method === "email"
        ? await supabase.auth.verifyOtp({ email: sentTo, token, type: "email" })
        : await supabase.auth.verifyOtp({ phone: sentTo, token, type: "sms" });
    if (error) {
      setBusy(null);
      setCodeError("That code didn't work. Check it, or send a new one.");
      return;
    }
    // The session cookie is set; refresh so the header shows the signed-in nav.
    router.replace(setup);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-lg border border-edge p-5">
        <button
          type="button"
          onClick={signInWithPasskey}
          disabled={busy !== null}
          className={primary}
        >
          {busy === "passkey"
            ? "Waiting for your passkey…"
            : "Sign in with a passkey"}
        </button>
        <button
          type="button"
          onClick={signInWithGoogle}
          disabled={busy !== null}
          className={`${secondary} flex items-center justify-center gap-2`}
        >
          <GoogleMark />
          {busy === "google" ? "Opening Google…" : "Continue with Google"}
        </button>
        <p className="text-xs text-bark">
          A passkey is Face ID, Touch ID, Windows Hello, your phone or a
          security key. No password to remember.
        </p>
        {topError && (
          <p role="alert" className={errorText}>
            {topError}
          </p>
        )}
      </section>

      <section className="space-y-4 rounded-lg border border-edge p-5">
        <div className="space-y-1">
          <h2 className="font-medium text-ink">Or get a one-time code</h2>
          <p className="text-sm text-bark">
            New here? This creates your account.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Where to send the code"
          className="flex gap-1 rounded-lg bg-moss p-1"
        >
          {(["email", "phone"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={method === m}
              onClick={() => switchMethod(m)}
              className={`${tab} ${method === m ? "bg-white font-medium text-ink shadow-sm" : "text-bark hover:text-ink"}`}
            >
              {m === "email" ? "Email" : "Phone"}
            </button>
          ))}
        </div>

        {sentTo ? (
          <form onSubmit={verifyCode} className="space-y-3">
            <label className="block space-y-1 text-sm text-ink/85">
              <span>
                Enter the code we sent to{" "}
                <span className="font-medium text-ink">
                  {method === "email" ? sentTo : formatPhone(sentTo)}
                </span>
                {method === "email" && (
                  <span className="text-bark">
                    {" "}
                    (or open the link in that email on this device)
                  </span>
                )}
              </span>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(e) =>
                  setCode(e.target.value.replace(/\D/g, "").slice(0, 10))
                }
                className={`${input} tracking-[0.4em]`}
              />
            </label>
            {codeError && (
              <p role="alert" className={errorText}>
                {codeError}
              </p>
            )}
            <button
              type="submit"
              disabled={busy !== null || code.length < 6}
              className={primary}
            >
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
                onClick={() => switchMethod(method)}
                className="cursor-pointer underline hover:text-ink"
              >
                {method === "email"
                  ? "Use a different email"
                  : "Use a different number"}
              </button>
            </p>
          </form>
        ) : (
          <form onSubmit={sendCode} className="space-y-3">
            <label className="block space-y-1 text-sm text-ink/85">
              <span>{method === "email" ? "Email" : "Mobile number"}</span>
              <input
                type={method === "email" ? "email" : "tel"}
                required
                autoComplete={method === "email" ? "email" : "tel"}
                placeholder={
                  method === "email" ? "you@example.com" : "(555) 123-4567"
                }
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className={input}
              />
            </label>
            {codeError && (
              <p role="alert" className={errorText}>
                {codeError}
              </p>
            )}
            <button
              type="submit"
              disabled={busy !== null}
              className={secondary}
            >
              {busy === "send"
                ? "Sending…"
                : method === "email"
                  ? "Email me a code"
                  : "Text me a code"}
            </button>
            {method === "phone" && (
              <p className="text-xs text-bark">
                Message and data rates may apply.
              </p>
            )}
          </form>
        )}
      </section>
      <p className="text-center text-xs text-bark">
        By continuing you agree to our{" "}
        <Link href="/terms" className="underline hover:text-ink">
          Terms of Service
        </Link>{" "}
        and{" "}
        <Link href="/privacy" className="underline hover:text-ink">
          Privacy Policy
        </Link>
        .
      </p>
    </div>
  );
}
