"use client";

import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

export function LoginForm() {
  const params = useSearchParams();
  const nextParam = params.get("next") ?? "/";
  const next = /^\/(?!\/)/.test(nextParam) ? nextParam : "/";

  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(
    params.get("error") ? "That sign-in link has expired or was already used. Request a new one." : null,
  );

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    setError(null);
    const { error } = await createClient().auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
        data: name ? { full_name: name } : undefined,
      },
    });
    if (error) {
      setError("We could not send the link. Check the address and try again.");
      setState("idle");
    } else {
      setState("sent");
    }
  }

  if (state === "sent") {
    return (
      <p className="rounded-md border border-neutral-800 p-4 text-sm text-neutral-300">
        Check <span className="text-white">{email}</span> for your sign-in link.
      </p>
    );
  }

  const input =
    "w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-white outline-none focus:border-neutral-400";
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <label className="block space-y-1 text-sm text-neutral-300">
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
      <label className="block space-y-1 text-sm text-neutral-300">
        <span>
          Name <span className="text-neutral-500">(first time only)</span>
        </span>
        <input
          type="text"
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={input}
        />
      </label>
      {error && <p className="text-sm text-red-400">{error}</p>}
      <button
        type="submit"
        disabled={state === "sending"}
        className="w-full cursor-pointer rounded-md bg-white px-4 py-2 text-sm font-medium text-black hover:bg-neutral-200 disabled:opacity-50"
      >
        {state === "sending" ? "Sending…" : "Email me a link"}
      </button>
    </form>
  );
}
