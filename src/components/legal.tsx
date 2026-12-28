import type { ReactNode } from "react";

export const CONTACT_EMAIL = "info@madebystress.com";
export const STUDIO_ADDRESS = "918 S Horton St, Ste 809, Seattle, WA 98134";

/** Layout for the privacy policy and terms of service. */
export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <article className="mx-auto max-w-2xl space-y-8 text-sm leading-relaxed text-ink/85 [&_a]:text-leaf [&_a]:underline [&_h2]:pt-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-ink [&_h3]:font-medium [&_h3]:text-ink [&_li]:pl-1 [&_ol]:list-decimal [&_ol]:space-y-2 [&_ol]:pl-5 [&_section]:space-y-3 [&_strong]:text-ink [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-ink">{title}</h1>
        <p className="text-bark">Last updated {updated}</p>
      </header>
      {children}
    </article>
  );
}

export function ContactBlock() {
  return (
    <p>
      Stress Studios, LLC
      <br />
      {STUDIO_ADDRESS}
      <br />
      <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
    </p>
  );
}
