import type { Booking } from "./types";

/** A booking with the names needed to describe it in alerts and emails. */
export interface BookingDetail {
  booking: Booking;
  serviceName: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  /** The customer opted out of their work being used to promote the studio. */
  customerNoPromo: boolean;
  /** Who runs it: the session's team member, or whoever claimed a request. */
  staffNames: string[];
  staffIds: string[];
  /** A session currently offered to the rest of the team. */
  offered: boolean;
  /** Paid extras on this booking, e.g. "Rush mix and master". */
  addonNames: string[];
}

/** "Tracking Session + Rush mix and master", for compact one-line labels. */
export const serviceLabel = (d: BookingDetail) =>
  [d.serviceName, ...d.addonNames].join(" + ");
