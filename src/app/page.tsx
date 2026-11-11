import Link from "next/link";
import { Suspense } from "react";
import { createPublicClient } from "@/lib/supabase/server";
import { formatMoney } from "@/lib/time";
import type { Service } from "@/lib/types";

async function Services() {
  const { data } = await createPublicClient()
    .from("services")
    .select("*")
    .eq("is_active", true)
    .order("sort_order");
  const services = (data ?? []) as Service[];
  if (!services.length) return <p className="text-neutral-500">Sessions will be listed here soon.</p>;

  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {services.map((s) => (
        <li key={s.id} className="rounded-lg border border-neutral-800 p-5">
          <h3 className="font-medium text-white">{s.name}</h3>
          {s.description && <p className="mt-1 text-sm text-neutral-400">{s.description}</p>}
          <p className="mt-3 text-sm text-neutral-300">
            {s.duration_minutes} min · {formatMoney(s.price_cents)}
            {s.deposit_percent < 100 && (
              <span className="text-neutral-500"> · {s.deposit_percent}% deposit to book</span>
            )}
          </p>
        </li>
      ))}
    </ul>
  );
}

export default function Home() {
  return (
    <div className="space-y-12">
      <section className="space-y-5">
        <h1 className="text-4xl font-semibold tracking-tight text-white">Book studio time</h1>
        <p className="max-w-xl text-neutral-400">
          Pick a session, choose an open time, and lock it in with a deposit. Times shown are
          the ones when the room and your engineer are both free.
        </p>
        <Link
          href="/book"
          className="inline-block rounded-md bg-white px-5 py-2.5 text-sm font-medium text-black hover:bg-neutral-200"
        >
          Book a session
        </Link>
      </section>
      <section className="space-y-4">
        <h2 className="text-lg font-medium text-white">Sessions</h2>
        <Suspense fallback={<p className="text-neutral-500">Loading sessions…</p>}>
          <Services />
        </Suspense>
      </section>
    </div>
  );
}
