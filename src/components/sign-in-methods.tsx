"use client";

import type { UserIdentity } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { syncContactFromLogin } from "@/app/account/actions";
import { formatPhone, normalizePhone } from "@/lib/phone";
import { createClient } from "@/lib/supabase/client";

const input =
  "w-full rounded-md border border-edge bg-field px-3 py-2 text-sm text-ink outline-none focus:border-leaf";
const smallButton =
  "cursor-pointer rounded-md border border-leaf px-3 py-1.5 text-sm text-leaf hover:bg-moss disabled:cursor-not-allowed disabled:opacity-50";
const link = "cursor-pointer text-sm text-bark underline hover:text-ink";
const errorText = "text-sm text-red-700";

interface Props {
  email: string | null;
  phone: string | null;
}

type Editing = "email" | "phone" | null;

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error && "code" in error
    ? String(error.code)
    : undefined;
}

/**
 * The ways this account can sign in: email or phone (each confirmed with a
 * one-time code), and Google. Passkeys are managed in their own section.
 */
export function SignInMethods({ email, phone }: Props) {
  const router = useRouter();
  const [identities, setIdentities] = useState<UserIdentity[] | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [value, setValue] = useState("");
  const [pending, setPending] = useState<string | null>(null); // address/number a code was sent to
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    createClient()
      .auth.getUserIdentities()
      .then(({ data }) => setIdentities(data?.identities ?? []));
  }, []);

  const google = identities?.find((i) => i.provider === "google") ?? null;
  const googleEmail =
    (google?.identity_data?.email as string | undefined) ??
    (google ? "your Google account" : null);

  function start(kind: Editing) {
    setEditing(kind);
    setValue("");
    setPending(null);
    setCode("");
    setError(null);
    setNotice(null);
  }

  async function sendCode(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const supabase = createClient();
    setBusy(true);
    if (editing === "email") {
      const address = value.trim().toLowerCase();
      const { error } = await supabase.auth.updateUser(
        { email: address },
        {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent("/account?signin=email")}`,
        },
      );
      setBusy(false);
      if (error) {
        setError(
          errorCode(error) === "email_exists"
            ? "That email already belongs to another account."
            : "We couldn't send a code to that address. Check it and try again.",
        );
        return;
      }
      setPending(address);
    } else {
      const number = normalizePhone(value);
      if (!number) {
        setBusy(false);
        setError(
          "Enter a mobile number, like (555) 123-4567, or +44… for other countries.",
        );
        return;
      }
      const { error } = await supabase.auth.updateUser({ phone: number });
      setBusy(false);
      if (error) {
        const c = errorCode(error);
        setError(
          c === "phone_exists"
            ? "That number already belongs to another account."
            : c === "phone_provider_disabled" || c === "sms_send_failed"
              ? "We can't send texts right now. Try again later."
              : "We couldn't text that number. Check it and try again.",
        );
        return;
      }
      setPending(number);
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    if (!pending) return;
    setBusy(true);
    setError(null);
    const supabase = createClient();
    const { error } =
      editing === "email"
        ? await supabase.auth.verifyOtp({
            email: pending,
            token: code.trim(),
            type: "email_change",
          })
        : await supabase.auth.verifyOtp({
            phone: pending,
            token: code.trim(),
            type: "phone_change",
          });
    if (error) {
      setBusy(false);
      setError("That code didn't work. Check it, or send a new one.");
      return;
    }
    await syncContactFromLogin();
    setBusy(false);
    setEditing(null);
    setNotice(editing === "email" ? "Email updated." : "Phone number updated.");
    router.refresh();
  }

  async function connectGoogle() {
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.linkIdentity({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent("/account?signin=google")}`,
      },
    });
    if (error) {
      setBusy(false);
      setError(
        errorCode(error) === "manual_linking_disabled"
          ? "Connecting Google to an existing account isn't switched on yet. Please contact the studio."
          : "Couldn't start Google sign-in. Try again.",
      );
    }
    // On success the browser is on its way to Google.
  }

  async function disconnectGoogle() {
    if (!google) return;
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.unlinkIdentity(google);
    setBusy(false);
    if (error) {
      setError(
        errorCode(error) === "single_identity_not_deletable"
          ? "Google is your only way to sign in. Add an email or phone number first."
          : "Couldn't disconnect Google. Try again.",
      );
      return;
    }
    setIdentities(
      (ids) => ids?.filter((i) => i.identity_id !== google.identity_id) ?? null,
    );
    setNotice("Google disconnected.");
    router.refresh();
  }

  const row = "flex flex-wrap items-center justify-between gap-3 p-4 text-sm";

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-edge rounded-lg border border-edge">
        {(["email", "phone"] as const).map((kind) => {
          const current =
            kind === "email" ? email : phone ? formatPhone(phone) : null;
          return (
            <li key={kind} className="space-y-3 p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-ink">
                    {kind === "email" ? "Email code" : "Text message code"}
                  </p>
                  <p className="text-bark">{current ?? "Not added"}</p>
                </div>
                {editing !== kind && (
                  <button
                    type="button"
                    className={smallButton}
                    onClick={() => start(kind)}
                  >
                    {current
                      ? "Change"
                      : kind === "email"
                        ? "Add email"
                        : "Add phone"}
                  </button>
                )}
              </div>

              {editing === kind &&
                (pending ? (
                  <form onSubmit={verify} className="space-y-2">
                    <label className="block space-y-1 text-ink/85">
                      <span>
                        Enter the code we sent to{" "}
                        <span className="font-medium text-ink">
                          {kind === "email" ? pending : formatPhone(pending)}
                        </span>
                        {kind === "email" &&
                          " (or open the link in that email)"}
                      </span>
                      <input
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        required
                        value={code}
                        onChange={(e) =>
                          setCode(
                            e.target.value.replace(/\D/g, "").slice(0, 10),
                          )
                        }
                        className={`${input} tracking-[0.3em]`}
                      />
                    </label>
                    <div className="flex flex-wrap items-center gap-4">
                      <button
                        type="submit"
                        disabled={busy || code.length < 6}
                        className={smallButton}
                      >
                        {busy ? "Checking…" : "Confirm"}
                      </button>
                      <button
                        type="button"
                        className={link}
                        onClick={() => start(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={sendCode} className="space-y-2">
                    <input
                      type={kind === "email" ? "email" : "tel"}
                      required
                      autoComplete={kind === "email" ? "email" : "tel"}
                      placeholder={
                        kind === "email" ? "you@example.com" : "(555) 123-4567"
                      }
                      value={value}
                      onChange={(e) => setValue(e.target.value)}
                      aria-label={
                        kind === "email"
                          ? "New email address"
                          : "New mobile number"
                      }
                      className={input}
                    />
                    <div className="flex flex-wrap items-center gap-4">
                      <button
                        type="submit"
                        disabled={busy}
                        className={smallButton}
                      >
                        {busy
                          ? "Sending…"
                          : kind === "email"
                            ? "Email me a code"
                            : "Text me a code"}
                      </button>
                      <button
                        type="button"
                        className={link}
                        onClick={() => start(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ))}
            </li>
          );
        })}

        <li className={row}>
          <div>
            <p className="text-ink">Google</p>
            <p className="text-bark">
              {identities === null
                ? "Checking…"
                : googleEmail
                  ? `Connected: ${googleEmail}`
                  : "Not connected"}
            </p>
          </div>
          {identities !== null &&
            (google ? (
              <button
                type="button"
                disabled={busy}
                className={link}
                onClick={disconnectGoogle}
              >
                Disconnect
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                className={smallButton}
                onClick={connectGoogle}
              >
                Connect Google
              </button>
            ))}
        </li>
      </ul>
      {error && (
        <p role="alert" className={errorText}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-leaf">
          {notice}
        </p>
      )}
    </div>
  );
}
