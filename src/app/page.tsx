import Link from "next/link";
import { Suspense } from "react";
import { priceLabel } from "@/lib/pricing";
import { createPublicClient } from "@/lib/supabase/server";
import type { Service } from "@/lib/types";
import { InlineLoader } from "@/components/spinning-logo";

async function Services() {
  const { data } = await createPublicClient()
    .from("services")
    .select("*")
    .eq("is_active", true)
    .order("sort_order");
  const services = (data ?? []) as Service[];
  if (!services.length) return <p className="text-bark">Sessions will be listed here soon.</p>;

  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {services.map((s) => {
        const { price, note } = priceLabel(s);
        return (
          <li key={s.id} className="flex flex-col rounded-lg border border-edge p-5">
            <h3 className="font-medium text-ink">{s.name}</h3>
            {s.description && <p className="mt-1 text-sm text-bark">{s.description}</p>}
            <p className="mt-3 text-sm">
              <span className="font-medium text-leaf">{price}</span>
              {note && <span className="text-bark"> · {note}</span>}
            </p>
            {s.details.length > 0 && (
              <ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-ink/80 marker:text-leaf">
                {s.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            )}
            <div className="mt-auto pt-4">
              <Link href={`/book?service=${s.id}`} className="text-sm text-leaf underline-offset-4 hover:underline">
                {s.scheduling === "slot" ? "Book a time" : "Start a request"}
                <span className="sr-only">: {s.name}</span>
              </Link>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default function Home() {
  return (
    <div className="space-y-12">
      <section className="space-y-5">
        <h1 className="text-4xl font-semibold tracking-tight text-ink">Book studio time</h1>
        <p className="max-w-xl text-bark">
          We&apos;re open 24/7. Pick a session, choose any open time at least 2 hours from
          now, and lock it in with a deposit. Times shown are the ones when the room and your
          engineer are both free.
        </p>
        <Link
          href="/book"
          className="inline-block rounded-md bg-forest px-5 py-2.5 text-sm font-medium text-white hover:bg-forest-deep"
        >
          Book a session
        </Link>
      </section>
      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-medium text-ink">Sessions</h2>
          <p className="text-xs text-bark">Prices as of 2026</p>
        </div>
        <Suspense fallback={<InlineLoader label="Loading sessions…" />}>
          <Services />
        </Suspense>
      </section>
    </div>
  );
}
