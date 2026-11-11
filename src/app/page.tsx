import Link from "next/link";
import { Suspense } from "react";
import { ServiceIcon } from "@/components/service-icon";
import { priceLabel } from "@/lib/pricing";
import { createPublicClient } from "@/lib/supabase/server";
import type { Service } from "@/lib/types";

async function Grid({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const [{ show }, { data }] = await Promise.all([
    searchParams,
    createPublicClient().from("services").select("*").eq("is_active", true).order("sort_order"),
  ]);
  const all = (data ?? []) as Service[];
  const services =
    show === "sessions"
      ? all.filter((s) => s.scheduling === "slot")
      : show === "requests"
        ? all.filter((s) => s.scheduling === "request")
        : all;

  if (!all.length) {
    return <p className="text-center font-mono text-sm uppercase text-ink/60">Price list coming soon</p>;
  }

  return (
    <ul className="grid grid-cols-2 gap-x-6 gap-y-16 md:grid-cols-3 lg:grid-cols-4">
      {services.map((s) => {
        const { price, note } = priceLabel(s);
        return (
          <li key={s.id}>
            <Link href={`/book?service=${s.id}`} className="group flex flex-col items-center text-center">
              <ServiceIcon
                name={s.name}
                className="h-28 w-28 text-ink transition-colors group-hover:text-forest sm:h-36 sm:w-36"
              />
              <span className="mt-8 font-mono text-sm tracking-widest text-ink uppercase">{s.name}</span>
              <span className="mt-1 font-mono text-xs tracking-wider text-forest uppercase">{price}</span>
              {note && <span className="font-mono text-[11px] tracking-wider text-ink/50 uppercase">{note}</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <div className="space-y-16 pt-6">
      <h1 className="sr-only">Stress Studios booking prices</h1>
      <Suspense fallback={<p className="text-center font-mono text-sm uppercase text-ink/60">Loading…</p>}>
        <Grid searchParams={searchParams} />
      </Suspense>
      <p className="text-center font-mono text-[11px] tracking-widest text-ink/50 uppercase">
        Booking prices as of 2026
      </p>
    </div>
  );
}
