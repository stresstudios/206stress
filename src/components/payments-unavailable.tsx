import Link from "next/link";

/** Shown in place of a card form while online payment isn't set up. */
export function PaymentsUnavailable({ what }: { what: "booking" | "payment" }) {
  return (
    <div className="max-w-xl space-y-3 rounded-lg border border-edge p-5 text-sm">
      <p className="font-medium text-ink">
        {what === "booking"
          ? "Online booking opens soon."
          : "Online payment opens soon."}
      </p>
      <p className="text-bark">
        {what === "booking"
          ? "We're finishing setting up deposits. Please check back shortly to lock in your session."
          : "We're finishing setting up card payments. You can still pay in person at the studio."}
      </p>
      <Link
        href="/"
        className="inline-block text-leaf underline-offset-4 hover:underline"
      >
        See our sessions and prices
      </Link>
    </div>
  );
}
