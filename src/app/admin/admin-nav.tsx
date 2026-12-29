"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const TEAM: [string, string][] = [
  ["work", "Up for grabs"],
  ["upcoming", "Upcoming"],
  ["requests", "Requests"],
  ["past", "Past"],
  ["balances", "Balances"],
  ["paid", "Paid at studio"],
  ["calendars", "Calendars"],
];
const ADMIN: [string, string][] = [
  ["manual", "Add cash booking"],
  ["sessions", "Who runs what"],
  ["prices", "Prices"],
  ["limits", "Length limits"],
  ["team", "Team"],
];

const base = "whitespace-nowrap rounded-md px-2.5 py-1";
const idle = `${base} text-bark hover:bg-moss hover:text-ink`;
const active = `${base} bg-forest font-medium text-white`;

/**
 * Jump links to each part of the admin page, kept on screen while
 * scrolling. The link for the section you clicked, or the one you have
 * scrolled to, turns green.
 */
export function AdminNav({ isAdmin }: { isAdmin: boolean }) {
  const links = isAdmin ? [...TEAM, ...ADMIN] : TEAM;
  const [current, setCurrent] = useState<string | null>(null);
  const bar = useRef<HTMLElement>(null);
  // After a click, ignore scroll updates until the jump settles, so the
  // clicked link stays green even when its section can't reach the top.
  const lockUntil = useRef(0);

  useEffect(() => {
    const ids = links.map(([id]) => id);
    let frame = 0;
    function update() {
      frame = 0;
      if (performance.now() < lockUntil.current) return;
      const line = (bar.current?.getBoundingClientRect().bottom ?? 0) + 24;
      let found: string | null = null;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= line) found = id;
      }
      // At the very bottom the last sections may never reach the line.
      const atBottom =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 2;
      if (atBottom) {
        const visible = ids.filter((id) => {
          const r = document.getElementById(id)?.getBoundingClientRect();
          return r && r.top < window.innerHeight && r.bottom > line;
        });
        if (visible.length && found && !visible.includes(found)) {
          found = visible[0];
        }
      }
      setCurrent(found);
    }
    function onScroll() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    const hash = window.location.hash.slice(1);
    if (ids.includes(hash)) setCurrent(hash);
    else update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
    // links only changes with isAdmin
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  function pick(id: string, at: number) {
    setCurrent(id);
    lockUntil.current = at + 800; // event time, on the performance.now() clock
  }

  return (
    <nav
      ref={bar}
      aria-label="Admin sections"
      className="sticky top-0 z-10 -mx-4 border-b border-edge bg-white/95 px-4 py-2 backdrop-blur"
    >
      <div className="flex flex-wrap items-center gap-1 text-sm">
        <Link href="/admin/deliver" className={idle}>
          Deliver files
        </Link>
        {isAdmin && (
          <>
            <Link href="/admin/distro" className={idle}>
              Distro
            </Link>
            <Link href="/admin/users" className={idle}>
              Users
            </Link>
          </>
        )}
        {links.map(([id, label], i) => (
          <span key={id} className="contents">
            {isAdmin && i === TEAM.length && (
              <span aria-hidden="true" className="mx-1 h-4 w-px bg-edge/40" />
            )}
            <a
              href={`#${id}`}
              onClick={(e) => pick(id, e.timeStamp)}
              aria-current={current === id ? "location" : undefined}
              className={current === id ? active : idle}
            >
              {label}
            </a>
          </span>
        ))}
      </div>
    </nav>
  );
}
