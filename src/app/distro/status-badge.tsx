import { STATUS_LABEL, type ReleaseStatus } from "@/lib/distro/rules";

const TONE: Record<ReleaseStatus, string> = {
  draft: "bg-edge/15 text-ink",
  submitted: "bg-blue-100 text-blue-900",
  changes_requested: "bg-amber-100 text-amber-900",
  approved: "bg-moss text-forest",
  delivered: "bg-forest/80 text-white",
  live: "bg-forest text-white",
};

export function StatusBadge({ status }: { status: ReleaseStatus }) {
  return (
    <span
      className={`inline-block rounded px-2 py-0.5 text-xs font-medium whitespace-nowrap ${TONE[status]}`}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}
