import type { Booking } from "./types";

/** A booking with the names needed to describe it in alerts and emails. */
export interface BookingDetail {
  booking: Booking;
  serviceName: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  staffNames: string[];
  /** Paid extras on this booking, e.g. "Rush mix and master". */
  addonNames: string[];
}

/** "Tracking Session + Rush mix and master", for compact one-line labels. */
export const serviceLabel = (d: BookingDetail) => [d.serviceName, ...d.addonNames].join(" + ");
