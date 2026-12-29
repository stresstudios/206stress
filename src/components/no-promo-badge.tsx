/** Shown to staff next to a customer who opted out of promotional use. */
export function NoPromoBadge({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span
      title="This client opted out: don't use their work, name or images to promote the studio."
      className="ml-2 inline-block rounded bg-amber-100 px-1.5 py-0.5 align-middle text-[11px] font-medium whitespace-nowrap text-amber-900"
    >
      Don&apos;t post
    </span>
  );
}
