import { describe, expect, it } from "vitest";
import {
  canDownload,
  canUpload,
  finalsUnlocked,
  lockReason,
  partCount,
  partSizeFor,
  storedName,
  MAX_STAFF_UPLOAD_BYTES,
  STORAGE_CAP_BYTES,
  STORAGE_LIMIT_BYTES,
} from "@/lib/delivery-rules";
import { filesReadyEmail } from "@/lib/email/templates";
import type { Booking, BookingFile } from "@/lib/types";

const MIB = 1024 ** 2;
const now = new Date("2027-01-10T12:00:00Z");

const booking = (over: Partial<Booking> = {}) =>
  ({
    id: "b1",
    customer_id: "client",
    status: "confirmed",
    pay_in_person: false,
    quote_required: false,
    balance_cents: 0,
    files_released_at: null,
    ...over,
  }) as Booking;

const file = (over: Partial<BookingFile> = {}) =>
  ({
    id: "f1",
    booking_id: "b1",
    kind: "final",
    status: "ready",
    created_at: "2027-01-05T00:00:00Z",
    uploaded_by: "staff",
    ...over,
  }) as BookingFile;

const client = { id: "client", staff: false };
const stranger = { id: "someone-else", staff: false };
const staff = { id: "staff", staff: true };

describe("final files unlock", () => {
  it("only once the booking is paid off", () => {
    expect(finalsUnlocked(booking())).toBe(true);
    expect(finalsUnlocked(booking({ balance_cents: 5_000 }))).toBe(false);
    expect(lockReason(booking({ balance_cents: 5_000 }))).toBe("pay");
  });

  it("not while a quote is still waiting for a price, whatever the balance", () => {
    expect(finalsUnlocked(booking({ quote_required: true, balance_cents: 0 }))).toBe(false);
    expect(lockReason(booking({ quote_required: true }))).toBe("quote");
  });

  it("for cash bookings, only when an admin releases them", () => {
    const cash = booking({ pay_in_person: true, balance_cents: 0 });
    expect(finalsUnlocked(cash)).toBe(false);
    expect(lockReason(cash)).toBe("release");
    expect(finalsUnlocked({ ...cash, files_released_at: "2027-01-09T00:00:00Z" })).toBe(true);
    // Marking it paid at the studio unlocks them too.
    expect(finalsUnlocked({ ...cash, paid_in_person_at: "2027-01-09T00:00:00Z" })).toBe(true);
  });

  it("never on cancelled or unpaid holds", () => {
    expect(finalsUnlocked(booking({ status: "cancelled" }))).toBe(false);
    expect(finalsUnlocked(booking({ status: "pending_payment" }))).toBe(false);
  });
});

describe("downloads", () => {
  it("let the client have previews any time, and finals only when unlocked", () => {
    const owing = booking({ balance_cents: 5_000 });
    expect(canDownload(client, owing, file({ kind: "preview" }), now)).toBe(true);
    expect(canDownload(client, owing, file({ kind: "final" }), now)).toBe(false);
    expect(canDownload(client, booking(), file({ kind: "final" }), now)).toBe(true);
  });

  it("are refused to anyone else's account", () => {
    expect(canDownload(stranger, booking(), file({ kind: "preview" }), now)).toBe(false);
  });

  it("are allowed for staff even while locked", () => {
    expect(canDownload(staff, booking({ balance_cents: 5_000 }), file(), now)).toBe(true);
  });

  it("stop once a file is removed or past 90 days", () => {
    expect(canDownload(client, booking(), file({ status: "removed" }), now)).toBe(false);
    expect(canDownload(client, booking(), file({ created_at: "2026-10-01T00:00:00Z" }), now)).toBe(false);
  });
});

describe("uploads", () => {
  it("staff upload previews and finals; clients only their own stems", () => {
    expect(canUpload(staff, booking(), "final")).toBe(true);
    expect(canUpload(client, booking(), "final")).toBe(false);
    expect(canUpload(client, booking(), "client")).toBe(true);
    expect(canUpload(stranger, booking(), "client")).toBe(false);
    expect(canUpload(staff, booking({ status: "cancelled" }), "preview")).toBe(false);
    // A team member who booked a session can send stems like any client.
    const ownBooking = booking({ customer_id: "staff" });
    expect(canUpload(staff, ownBooking, "client")).toBe(true);
    expect(canUpload(staff, booking(), "client")).toBe(false);
  });

  it("split big files into parts R2 accepts", () => {
    expect(partSizeFor(100 * MIB)).toBe(16 * MIB);
    for (const size of [1, 16 * MIB, 3e9, MAX_STAFF_UPLOAD_BYTES, 200e9]) {
      const part = partSizeFor(size);
      expect(part).toBeGreaterThanOrEqual(5 * MIB);
      expect(partCount(size, part)).toBeLessThanOrEqual(10_000);
    }
  });

  it("never let one file exceed the storage cap, which stays under Cloudflare's 10 GB", () => {
    expect(MAX_STAFF_UPLOAD_BYTES).toBeLessThan(STORAGE_CAP_BYTES);
    expect(STORAGE_CAP_BYTES).toBeLessThan(STORAGE_LIMIT_BYTES);
  });

  it("keep stored names safe", () => {
    expect(storedName("../../Final Mix (v2) ✨.wav")).toBe("Final_Mix_v2_.wav");
    expect(storedName("///")).toBe("file");
  });
});

describe("files ready email", () => {
  it("links to the client's bookings and warns files are removed after download", () => {
    const e = filesReadyEmail({
      customerName: "Dre Coleman",
      service: "Mixing",
      when: null,
      totalCents: 15_000,
      paidCents: 15_000,
      currency: "USD",
      quoteRequired: false,
      payInPerson: false,
      payUrl: "https://studio.test/pay/abc",
      bookingsUrl: "https://studio.test/dashboard",
    });
    expect(e.subject).toBe("Your files are ready: Mixing");
    expect(e.html).toContain("https://studio.test/dashboard#files");
    expect(e.text).toContain("3 days after you first download");
  });
});
