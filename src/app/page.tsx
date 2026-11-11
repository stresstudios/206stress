import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { Fern, Leaf, TreeLine } from "@/components/foliage";
import { priceLabel } from "@/lib/pricing";
import { createPublicClient } from "@/lib/supabase/server";
import type { Service } from "@/lib/types";

async function Services() {
  const { data } = await createPublicClient()
    .from("services")
    .select("*")
    .eq("is_active", true)
    .order("sort_order");
  const services = (data ?? []) as Service[];
  if (!services.length) return <p className="text-bark">Our price list will be posted here soon.</p>;

  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {services.map((s) => {
        const { price, note } = priceLabel(s);
        return (
          <li key={s.id} className="flex flex-col rounded-xl border border-sand bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h3 className="text-lg font-semibold text-ink">{s.name}</h3>
              <p className="text-right">
                <span className="text-lg font-semibold text-forest">{price}</span>
                {note && <span className="block text-xs text-bark">{note}</span>}
              </p>
            </div>
            {s.description && <p className="mt-1 text-sm text-bark">{s.description}</p>}
            {s.details.length > 0 && (
              <ul className="mt-3 space-y-1.5 text-sm text-ink/85">
                {s.details.map((d) => (
                  <li key={d} className="flex gap-2">
                    <Leaf className="mt-1 h-3 w-3 shrink-0 text-leaf" />
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-auto pt-4">
              <Link
                href={`/book?service=${s.id}`}
                className="inline-block rounded-md border border-forest px-4 py-1.5 text-sm font-medium text-forest hover:bg-forest hover:text-white"
              >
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
    <div className="space-y-14">
      <section className="relative isolate overflow-hidden rounded-2xl bg-gradient-to-b from-forest to-forest-deep text-white">
        <Fern seed={5} className="absolute -top-6 -right-6 -z-10 hidden w-64 sm:block -scale-x-100 rotate-180 text-leaf/40" />
        <Fern seed={11} className="absolute top-24 -left-14 -z-10 hidden w-56 sm:block rotate-[30deg] text-leaf/25" />
        <div className="flex flex-col gap-8 px-6 pt-12 sm:flex-row sm:items-center sm:justify-between sm:px-12 sm:pt-16">
          <div className="max-w-xl space-y-5">
            <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
              Make it at Stress Studios
            </h1>
            <p className="text-white/85">
              Recording, mixing and mastering, music videos, reels, podcasts and photo shoots.
              Pick an open time and lock it in with a deposit.
            </p>
            <Link
              href="/book"
              className="inline-block rounded-md bg-white px-5 py-2.5 text-sm font-semibold text-forest-deep hover:bg-moss"
            >
              Book a session
            </Link>
          </div>
          <Image
            src="/logo-white.png"
            alt="Stress Studios"
            width={160}
            height={184}
            priority
            className="hidden shrink-0 opacity-95 sm:block"
          />
        </div>
        <TreeLine back="fill-leaf/30" front="fill-ink/45" className="mt-6 h-28 sm:h-36" />
      </section>

      <section className="space-y-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-2xl font-semibold text-ink">Booking prices</h2>
          <p className="text-sm text-bark">As of 2026</p>
        </div>
        <Suspense fallback={<p className="text-bark">Loading prices…</p>}>
          <Services />
        </Suspense>
      </section>
    </div>
  );
}
