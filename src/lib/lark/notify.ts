import "server-only";
import { serverEnv } from "../env";
import { serviceLabel, type BookingDetail } from "../booking-detail";
import { larkApi, larkAppConfigured, type LarkCard } from "./client";

const md = (content: string) => ({
  tag: "div",
  text: { tag: "lark_md", content },
});

export function card(
  template: string,
  title: string,
  lines: string[],
  link?: string,
): LarkCard {
  const elements: unknown[] = [md(lines.join("\n"))];
  if (link) {
    elements.push({
      tag: "action",
      actions: [
        {
          tag: "button",
          text: { tag: "plain_text", content: "View receipt" },
          url: link,
          type: "default",
        },
      ],
    });
  }
  return {
    config: { wide_screen_mode: true },
    header: { template, title: { tag: "plain_text", content: title } },
    elements,
  };
}

/**
 * Mirrors a booking into the team's tracking sheet (a Lark Base table).
 * Creates the row the first time and updates it afterwards. Returns the
 * record id to store on the booking, or null when Base is not configured.
 *
 * The table needs these columns: Booking ID (text), Client (text),
 * Email (text), Service (text), Team (text), Start (date), End (date),
 * Status (text), Total (number), Paid (number), Balance (number).
 */
export async function syncBookingToBase(
  d: BookingDetail,
): Promise<string | null> {
  const { bitableAppToken, bitableTableId } = serverEnv.lark;
  if (!larkAppConfigured() || !bitableAppToken || !bitableTableId) return null;

  const { booking: b } = d;
  const fields = {
    "Booking ID": b.id,
    Client: d.customerName,
    Email: d.customerEmail ?? "",
    Service: serviceLabel(d),
    Team: d.staffNames.join(", "),
    // Requests have no slot yet; leave the date cells empty.
    ...(b.starts_at && b.ends_at
      ? { Start: Date.parse(b.starts_at), End: Date.parse(b.ends_at) }
      : {}),
    Status: b.quote_required ? `${b.status} (quote needed)` : b.status,
    Total: b.total_cents / 100,
    Paid: b.amount_paid_cents / 100,
    Balance: (b.total_cents - b.amount_paid_cents) / 100,
  };
  const base = `/bitable/v1/apps/${bitableAppToken}/tables/${bitableTableId}/records`;

  if (b.lark_record_id) {
    await larkApi("PUT", `${base}/${b.lark_record_id}`, { fields });
    return b.lark_record_id;
  }
  const created = await larkApi<{ record: { record_id: string } }>(
    "POST",
    base,
    { fields },
  );
  return created.record.record_id;
}
