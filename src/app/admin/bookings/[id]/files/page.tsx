import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { BookingActions } from "@/app/admin/booking-actions";
import { BookingFiles } from "@/components/booking-files";
import { FileUploader } from "@/components/file-uploader";
import { getSessionUser, isStaff } from "@/lib/auth";
import { serviceLabel } from "@/lib/booking-detail";
import { loadBookingDetail } from "@/lib/bookings";
import { loadFiles, loadLinks } from "@/lib/deliveries";
import { ClientMaterial } from "@/components/client-material";
import {
  formatBytes,
  MAX_STAFF_UPLOAD_BYTES,
  STORAGE_CAP_BYTES,
} from "@/lib/delivery-rules";
import { publicEnv } from "@/lib/env";
import { r2Configured } from "@/lib/r2";
import { createAdminClient } from "@/lib/supabase/server";
import { formatWhen } from "@/lib/time";
import { FILE_NOTICES } from "@/lib/file-notices";
import { PageLoader } from "@/components/spinning-logo";

export const metadata: Metadata = { title: "Files", robots: { index: false } };

const button =
  "inline-block cursor-pointer rounded-md border border-edge px-3 py-1 text-ink/85 hover:border-leaf";

async function Files({
  params,
  searchParams,
}: PageProps<"/admin/bookings/[id]/files">) {
  const user = await getSessionUser();
  const { id } = await params;
  if (!user) redirect(`/login?next=/admin/bookings/${id}/files`);
  if (!isStaff(user)) redirect("/dashboard");
  const notice = FILE_NOTICES[String((await searchParams).notice ?? "")];

  const admin = createAdminClient();
  const detail = /^[0-9a-f-]{36}$/i.test(id)
    ? await loadBookingDetail(admin, id)
    : null;
  if (!detail) notFound();
  const b = detail.booking;
  const [fileMap, linkMap, { data: svc }] = await Promise.all([
    loadFiles(admin, [b.id]),
    loadLinks(admin, [b.id]),
    admin
      .from("services")
      .select("needs_client_files")
      .eq("id", b.service_id)
      .maybeSingle(),
  ]);
  const files = fileMap.get(b.id) ?? [];
  const links = linkMap.get(b.id) ?? [];
  const { data: used } = await admin.rpc("delivery_storage_bytes");
  const active = b.status === "confirmed" || b.status === "completed";
  const returnTo = `/admin/bookings/${b.id}/files`;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/deliver" className="text-sm text-leaf underline">
          ← All customers
        </Link>
        <h2 className="mt-2 text-lg font-medium text-ink">
          {serviceLabel(detail)} for {detail.customerName}
        </h2>
        <p className="text-sm text-bark">
          {formatWhen(b, publicEnv.studioTimezone)}
        </p>
        <div className="mt-3">
          <BookingActions
            detail={detail}
            viewerId={user.id}
            isAdmin={user.role === "admin"}
            canDelete={false}
          />
        </div>
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-md border border-edge px-4 py-3 text-sm text-ink/85"
        >
          {notice}
        </p>
      )}

      {!r2Configured() ? (
        <p className="rounded-md border border-edge px-4 py-3 text-sm text-bark">
          File delivery isn&apos;t set up yet: add the R2 keys (R2_ACCOUNT_ID,
          R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET) in Vercel.
        </p>
      ) : (
        <section className="space-y-3">
          <h3 className="font-medium text-ink">Upload</h3>
          <p className="text-sm text-bark">
            Previews (tagged mixes, watermarked or low-res photos and video) can
            be downloaded by the client any time. Finals stay locked until the
            booking is paid off. Storage in use:{" "}
            {formatBytes(Number(used ?? 0))} of {formatBytes(STORAGE_CAP_BYTES)}
            ; files the client has downloaded are cleared after 3 days, or
            sooner if space is needed.
          </p>
          {active ? (
            <FileUploader
              bookingId={b.id}
              kinds={[
                {
                  kind: "preview",
                  label: "Preview: tagged MP3, watermarked photo or clip",
                },
                {
                  kind: "final",
                  label: "Final: WAV, edited photos, edited video",
                },
              ]}
              maxBytes={MAX_STAFF_UPLOAD_BYTES}
              buttonClass={button}
            />
          ) : (
            <p className="text-sm text-bark">
              Files can only be added to confirmed or finished bookings.
            </p>
          )}
        </section>
      )}

      <section className="space-y-3">
        <h3 className="font-medium text-ink">From the client</h3>
        <ClientMaterial
          booking={b}
          links={links}
          hasClientFiles={files.some(
            (f) => f.kind === "client" && f.status === "ready",
          )}
          required={Boolean(svc?.needs_client_files)}
          viewer={{ id: user.id, staff: true }}
          returnTo={returnTo}
        />
        {links.length === 0 &&
          !files.some((f) => f.kind === "client") &&
          !svc?.needs_client_files && (
            <p className="text-sm text-bark">Nothing from the client yet.</p>
          )}
      </section>

      <section id="files" className="space-y-3">
        <h3 className="font-medium text-ink">Files</h3>
        <BookingFiles
          booking={b}
          files={files}
          viewer={{ id: user.id, staff: true, admin: user.role === "admin" }}
          returnTo={returnTo}
        />
      </section>
    </div>
  );
}

export default function FilesPage(
  props: PageProps<"/admin/bookings/[id]/files">,
) {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold text-ink">Files</h1>
      <Suspense fallback={<PageLoader />}>
        <Files {...props} />
      </Suspense>
    </div>
  );
}
