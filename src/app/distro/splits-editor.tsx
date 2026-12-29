"use client";

import { useState } from "react";
import { splitsTotal, type Split } from "@/lib/distro/rules";
import { saveSplits } from "./actions";

const input =
  "w-full rounded-md border border-edge bg-field px-2 py-1.5 text-sm text-ink disabled:opacity-60";

/** Who gets paid and what share. The total must reach exactly 100%. */
export function SplitsEditor({
  releaseId,
  initial,
  editable,
  back,
}: {
  releaseId: string;
  initial: Split[];
  editable: boolean;
  back: string;
}) {
  const [rows, setRows] = useState<Split[]>(
    initial.length
      ? initial
      : [{ name: "", email: "", role: "Artist", share: 100 }],
  );
  const total = splitsTotal(rows);
  const set = (i: number, patch: Partial<Split>) =>
    setRows((r) => r.map((row, n) => (n === i ? { ...row, ...patch } : row)));

  return (
    <form action={saveSplits} className="space-y-3">
      <input type="hidden" name="releaseId" value={releaseId} />
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="splits" value={JSON.stringify(rows)} />
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-bark">
            <tr>
              <th className="py-1 pr-2 font-medium">Name</th>
              <th className="py-1 pr-2 font-medium">Email (for payouts)</th>
              <th className="py-1 pr-2 font-medium">Role</th>
              <th className="w-24 py-1 pr-2 font-medium">Share %</th>
              {editable && <th className="w-8" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((s, i) => (
              <tr key={i}>
                <td className="py-1 pr-2">
                  <input
                    className={input}
                    value={s.name}
                    disabled={!editable}
                    aria-label={`Split ${i + 1} name`}
                    onChange={(e) => set(i, { name: e.target.value })}
                  />
                </td>
                <td className="py-1 pr-2">
                  <input
                    className={input}
                    type="email"
                    value={s.email}
                    disabled={!editable}
                    aria-label={`Split ${i + 1} email`}
                    onChange={(e) => set(i, { email: e.target.value })}
                  />
                </td>
                <td className="py-1 pr-2">
                  <input
                    className={input}
                    value={s.role}
                    disabled={!editable}
                    placeholder="Artist, producer…"
                    aria-label={`Split ${i + 1} role`}
                    onChange={(e) => set(i, { role: e.target.value })}
                  />
                </td>
                <td className="py-1 pr-2">
                  <input
                    className={input}
                    type="number"
                    min={0}
                    max={100}
                    step={0.01}
                    value={Number.isFinite(s.share) ? s.share : ""}
                    disabled={!editable}
                    aria-label={`Split ${i + 1} share`}
                    onChange={(e) =>
                      set(i, {
                        share:
                          e.target.value === "" ? 0 : Number(e.target.value),
                      })
                    }
                  />
                </td>
                {editable && (
                  <td className="py-1">
                    <button
                      type="button"
                      onClick={() =>
                        setRows((r) => r.filter((_, n) => n !== i))
                      }
                      aria-label={`Remove split ${i + 1}`}
                      className="cursor-pointer px-1 text-bark hover:text-red-700"
                    >
                      ✕
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p
        className={`text-sm font-medium ${total === 100 ? "text-leaf" : "text-red-700"}`}
      >
        Total: {total}%{" "}
        {total === 100
          ? "✓"
          : `(must be exactly 100%, ${total < 100 ? `${Math.round((100 - total) * 100) / 100}% left` : `${Math.round((total - 100) * 100) / 100}% over`})`}
      </p>
      {editable && (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() =>
              setRows((r) => [
                ...r,
                { name: "", email: "", role: "", share: 0 },
              ])
            }
            className="cursor-pointer rounded-md border border-leaf px-3 py-1.5 text-sm text-leaf hover:bg-moss"
          >
            Add a person
          </button>
          <button
            type="submit"
            className="cursor-pointer rounded-md bg-forest px-4 py-1.5 text-sm font-medium text-white hover:bg-forest-deep"
          >
            Save splits
          </button>
        </div>
      )}
    </form>
  );
}
