import { Suspense } from "react";
import { PasskeyManager } from "@/components/passkey-manager";

export default function PasskeyPage() {
  return (
    <div className="mx-auto max-w-md space-y-6">
      <h1 className="text-2xl font-semibold text-ink">Your passkeys</h1>
      <Suspense fallback={<p className="text-bark">Loading…</p>}>
        <PasskeyManager />
      </Suspense>
    </div>
  );
}
