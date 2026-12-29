"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

interface Passkey {
  id: string;
  friendly_name?: string;
  created_at: string;
  last_used_at?: string;
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

/**
 * Where a signed-in user creates and removes passkeys. New accounts land
 * here from their emailed link, so the first thing they do is create one.
 */
export function PasskeyManager({
  showContinue = true,
}: {
  showContinue?: boolean;
}) {
  const params = useSearchParams();
  const nextParam = params.get("next") ?? "/dashboard";
  const next = /^\/(?!\/)/.test(nextParam) ? nextParam : "/dashboard";

  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((res: { data: unknown; error: unknown }) => {
    if (res.error)
      setError("Couldn't load your passkeys. Refresh to try again.");
    setPasskeys((res.data ?? []) as Passkey[]);
  }, []);
  const refresh = () => createClient().auth.passkey.list().then(apply);

  useEffect(() => {
    let live = true;
    createClient()
      .auth.passkey.list()
      .then((res) => live && apply(res));
    return () => {
      live = false;
    };
  }, [apply]);

  async function create() {
    if (!window.PublicKeyCredential) {
      setError(
        "This browser does not support passkeys. Try a current version of Safari, Chrome, Edge or Firefox.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.registerPasskey();
    setBusy(false);
    if (error) {
      const code = "code" in error ? error.code : undefined;
      setError(
        code === "webauthn_credential_exists"
          ? "This device already has a passkey for your account."
          : code === "passkey_disabled"
            ? "Passkeys aren't switched on yet. Please contact the studio."
            : "The passkey wasn't created. Try again when you're ready.",
      );
      return;
    }
    await refresh();
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.passkey.delete({
      passkeyId: id,
    });
    setBusy(false);
    if (error) setError("Couldn't remove that passkey. Try again.");
    await refresh();
  }

  if (passkeys === null) return <p className="text-bark">Loading…</p>;
  const hasPasskey = passkeys.length > 0;

  return (
    <div className="space-y-5">
      <div className="space-y-3 rounded-lg border border-edge p-5">
        <p className="text-sm text-bark">
          {hasPasskey
            ? "You sign in with a passkey. Add one for each device you use."
            : "Create a passkey so you can sign in with Face ID, Touch ID, Windows Hello or your phone. This is how you'll sign in from now on."}
        </p>

        {hasPasskey && (
          <ul className="divide-y divide-edge text-sm">
            {passkeys.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <div>
                  <p className="text-ink">{p.friendly_name || "Passkey"}</p>
                  <p className="text-xs text-bark">
                    Added {day(p.created_at)}
                    {p.last_used_at && ` · last used ${day(p.last_used_at)}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => remove(p.id)}
                  disabled={busy || passkeys.length === 1}
                  title={
                    passkeys.length === 1
                      ? "Add another passkey before removing your only one"
                      : undefined
                  }
                  className="cursor-pointer text-bark underline hover:text-red-700 disabled:cursor-not-allowed disabled:no-underline disabled:opacity-40"
                >
                  Remove
                  <span className="sr-only">
                    {" "}
                    {p.friendly_name || "passkey"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <button
          type="button"
          onClick={create}
          disabled={busy}
          className={`w-full cursor-pointer rounded-md px-4 py-2.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
            hasPasskey
              ? "border border-leaf text-leaf hover:bg-moss"
              : "bg-forest text-white hover:bg-forest-deep"
          }`}
        >
          {busy
            ? "Working…"
            : hasPasskey
              ? "Add another passkey"
              : "Create a passkey"}
        </button>
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
      </div>

      {showContinue && (
        <Link
          href={next}
          className={
            hasPasskey
              ? "inline-block rounded-md bg-forest px-5 py-2.5 text-sm font-medium text-white hover:bg-forest-deep"
              : "inline-block text-sm text-bark underline hover:text-leaf"
          }
        >
          {hasPasskey ? "Continue" : "Not now"}
        </Link>
      )}
    </div>
  );
}
