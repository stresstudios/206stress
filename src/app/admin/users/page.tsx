import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { NoPromoBadge } from "@/components/no-promo-badge";
import { PageLoader } from "@/components/spinning-logo";
import { getSessionUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { setDistroAccess } from "./actions";

export const metadata: Metadata = {
  title: "Users",
  robots: { index: false },
};

const ROLE_LABEL: Record<string, string> = {
  customer: "Customer",
  employee: "Team",
  admin: "Admin",
};

interface Row {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  role: string;
  is_active: boolean;
  distro_access: boolean;
  promo_opt_out: boolean;
  created_at: string;
}

/** Every account, searchable, with a distribution switch on customer accounts. */
async function Users({ searchParams }: PageProps<"/admin/users">) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/admin/users");
  if (user.role !== "admin") redirect("/admin");
  const params = await searchParams;
  const q = String(params.q ?? "")
    .trim()
    .toLowerCase();
  const show = String(params.show ?? "");

  const { data } = await createAdminClient()
    .from("profiles")
    .select(
      "id, full_name, email, phone, role, is_active, distro_access, promo_opt_out, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(2000);
  const all = (data ?? []) as Row[];
  const rows = all.filter(
    (p) =>
      (!q ||
        [p.full_name, p.email, p.phone]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))) &&
      (show === "distro"
        ? p.distro_access
        : show === "nopromo"
          ? p.promo_opt_out
          : show
            ? p.role === show
            : true),
  );
  const filters: [string, string][] = [
    ["", "Everyone"],
    ["customer", "Customers"],
    ["employee", "Team"],
    ["admin", "Admins"],
    ["distro", "Distro access"],
    ["nopromo", "Opted out of promo"],
  ];
  const href = (s: string) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (s) sp.set("show", s);
    const str = sp.toString();
    return `/admin/users${str ? `?${str}` : ""}`;
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <Link href="/admin" className="text-sm text-leaf hover:underline">
          ← Admin
        </Link>
        <h1 className="text-2xl font-semibold text-ink">Users</h1>
        <p className="text-sm text-bark">
          {all.length} account{all.length === 1 ? "" : "s"}. Turn on{" "}
          <strong>Distro access</strong> for a customer to let them send
          releases for distribution. They keep everything else and get a Distro
          link in the menu. Roles are changed on the Admin page, under Team.
        </p>
      </div>

      <form className="flex flex-wrap gap-2" action="/admin/users">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search by name, email or phone"
          className="min-w-0 flex-1 rounded-md border border-edge bg-field px-3 py-2 text-sm"
        />
        {show && <input type="hidden" name="show" value={show} />}
        <button className="cursor-pointer rounded-md bg-forest px-4 py-2 text-sm font-medium text-white hover:bg-forest-deep">
          Search
        </button>
      </form>
      <nav aria-label="Filter users" className="flex flex-wrap gap-1 text-sm">
        {filters.map(([s, label]) => (
          <Link
            key={s}
            href={href(s)}
            aria-current={show === s ? "page" : undefined}
            className={`rounded-md px-2.5 py-1 ${show === s ? "bg-forest font-medium text-white" : "text-bark hover:bg-moss hover:text-ink"}`}
          >
            {label}
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <p className="text-sm text-bark">No accounts match.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-edge">
          <table className="w-full text-left text-sm">
            <thead className="text-bark">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Email / phone</th>
                <th className="px-4 py-2 font-medium">Role</th>
                <th className="px-4 py-2 font-medium">Distro access</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {rows.map((p) => (
                <tr key={p.id} className={p.is_active ? "" : "opacity-60"}>
                  <td className="px-4 py-2">
                    {p.full_name || <span className="text-bark">No name</span>}
                    {!p.is_active && (
                      <span className="ml-2 text-xs text-bark">(inactive)</span>
                    )}
                    <NoPromoBadge show={p.promo_opt_out} />
                  </td>
                  <td className="px-4 py-2">
                    <div>{p.email ?? "—"}</div>
                    {p.phone && <div className="text-bark">{p.phone}</div>}
                  </td>
                  <td className="px-4 py-2">
                    <span
                      className={`rounded px-2 py-0.5 text-xs ${p.role === "customer" ? "bg-moss text-ink" : "bg-forest text-white"}`}
                    >
                      {ROLE_LABEL[p.role] ?? p.role}
                    </span>
                  </td>
                  <td className="px-4 py-2">
                    {p.role === "customer" ? (
                      <form action={setDistroAccess}>
                        <input type="hidden" name="userId" value={p.id} />
                        <input
                          type="hidden"
                          name="on"
                          value={String(!p.distro_access)}
                        />
                        <button
                          type="submit"
                          role="switch"
                          aria-checked={p.distro_access}
                          aria-label={`Distro access for ${p.full_name || p.email || "this account"}`}
                          className="group flex cursor-pointer items-center gap-2"
                        >
                          <span
                            className={`relative inline-block h-5 w-9 rounded-full transition-colors ${p.distro_access ? "bg-forest" : "bg-edge/30"}`}
                          >
                            <span
                              className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${p.distro_access ? "left-[18px]" : "left-0.5"}`}
                            />
                          </span>
                          <span className="text-xs text-bark group-hover:text-ink">
                            {p.distro_access ? "On" : "Off"}
                          </span>
                        </button>
                      </form>
                    ) : (
                      <span className="text-xs text-bark">Has admin tools</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function UsersPage(props: PageProps<"/admin/users">) {
  return (
    <Suspense fallback={<PageLoader />}>
      <Users {...props} />
    </Suspense>
  );
}
