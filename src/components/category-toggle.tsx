"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

const OPTIONS = [
  { key: "sessions", label: "Sessions" },
  { key: "requests", label: "Requests" },
];

/**
 * The centred text toggle in the top navigation. It filters the price-list
 * grid on the home page; choosing the active one again shows everything.
 */
export function CategoryToggle() {
  const onHome = usePathname() === "/";
  const current = useSearchParams().get("show");
  return (
    <div className="flex items-center gap-5">
      {OPTIONS.map((o) => {
        const active = onHome && current === o.key;
        return (
          <Link
            key={o.key}
            href={active ? "/" : `/?show=${o.key}`}
            aria-current={active ? "true" : undefined}
            className={active || (onHome && !current) ? "text-ink" : "text-ink/35 hover:text-ink"}
          >
            {o.label}
          </Link>
        );
      })}
    </div>
  );
}
