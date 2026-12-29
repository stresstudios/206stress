import { formatMoney } from "../time";

/** What every customer email needs to know about a booking. */
export interface EmailBooking {
  customerName: string;
  /** "Tracking Session + Rush mix and master" */
  service: string;
  /** Formatted session time, or null for work with no slot (mixing, mastering). */
  when: string | null;
  totalCents: number;
  paidCents: number;
  currency: string;
  /** Cash booking: payment is handled in person, nothing is owed online. */
  payInPerson: boolean;
  /** True while the final price is still to be quoted. */
  quoteRequired: boolean;
  /** Where the client pays the balance. */
  payUrl: string;
  /** Their bookings list. */
  bookingsUrl: string;
}

export interface Email {
  subject: string;
  html: string;
  text: string;
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

const money = (b: EmailBooking, cents: number) =>
  formatMoney(cents, b.currency);
const balanceOf = (b: EmailBooking) =>
  b.quoteRequired || b.payInPerson
    ? 0
    : Math.max(b.totalCents - b.paidCents, 0);
const firstName = (b: EmailBooking) =>
  b.customerName.split(/\s+/)[0] || "there";

export interface Section {
  /** Plain paragraphs, escaped on output. */
  lines: string[];
  /** Label/value rows for the summary table. */
  rows: [string, string][];
  button?: { label: string; url: string };
  /** One small line under the button: text, then a link. */
  footnote?: { text: string; label: string; url: string };
}

/** One layout for every email: white page, black text, studio green button. */
function render(subject: string, b: EmailBooking, section: Section): Email {
  return studioEmail(subject, firstName(b), section);
}

/** The studio layout for any email, greeting `name` ("Hi Sam,"). */
export function studioEmail(
  subject: string,
  name: string,
  { lines, rows, button, footnote }: Section,
): Email {
  const html = `<!doctype html>
<html><body style="margin:0;background:#ffffff;color:#0a0a0a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td style="font-weight:700;letter-spacing:.06em;color:#1f5225;padding-bottom:24px">STRESS STUDIOS</td></tr>
<tr><td style="font-size:15px;line-height:1.55">
<p style="margin:0 0 16px">Hi ${esc(name || "there")},</p>
${lines.map((l) => `<p style="margin:0 0 16px">${esc(l)}</p>`).join("\n")}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;border-top:1px solid #3d2c1e;border-bottom:1px solid #3d2c1e">
${rows
  .map(
    ([k, v]) =>
      `<tr><td style="padding:8px 0;color:#7a5c3e">${esc(k)}</td><td align="right" style="padding:8px 0;font-weight:600">${esc(v)}</td></tr>`,
  )
  .join("\n")}
</table>
${
  button
    ? `<p style="margin:0 0 24px"><a href="${esc(button.url)}" style="display:inline-block;background:#1f5225;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:6px">${esc(button.label)}</a></p>`
    : ""
}
${
  footnote
    ? `<p style="margin:0 0 16px;color:#7a5c3e;font-size:13px">${esc(footnote.text)} <a href="${esc(footnote.url)}" style="color:#1f5225">${esc(footnote.label)}</a></p>`
    : ""
}
<p style="margin:0;color:#7a5c3e;font-size:13px">Questions? Just reply to this email.<br>Stress Studios, LLC</p>
</td></tr></table></td></tr></table></body></html>`;

  const text = [
    `Hi ${name || "there"},`,
    "",
    ...lines.flatMap((l) => [l, ""]),
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    ...(button ? [`${button.label}: ${button.url}`, ""] : []),
    ...(footnote
      ? [`${footnote.text} ${footnote.label}: ${footnote.url}`, ""]
      : []),
    "Questions? Just reply to this email.",
    "Stress Studios, LLC",
  ].join("\n");

  return { subject, html, text };
}

/** "Tracking Session" stays as is; "Photo Shoot" becomes "Photo Shoot session". */
const sessionName = (service: string) =>
  /\bsession$/i.test(service.trim()) ? service : `${service} session`;

function summaryRows(b: EmailBooking): [string, string][] {
  const rows: [string, string][] = [["Service", b.service]];
  if (b.when) rows.push(["When", b.when]);
  if (b.payInPerson) {
    rows.push(["Payment", "In person at the studio"]);
  } else if (b.quoteRequired) {
    rows.push(
      ["Deposit paid", money(b, b.paidCents)],
      ["Final price", "Quote to follow"],
    );
  } else {
    rows.push(
      ["Total", money(b, b.totalCents)],
      ["Paid", money(b, b.paidCents)],
    );
    rows.push([
      "Balance",
      balanceOf(b) ? money(b, balanceOf(b)) : "Paid in full",
    ]);
  }
  return rows;
}

/** Sent once, when Square confirms the first payment. */
export function bookingConfirmedEmail(b: EmailBooking): Email {
  const balance = balanceOf(b);
  const lines = b.when
    ? [`You're booked. We'll see you ${b.when}.`]
    : [
        "We've got your request and your payment. We'll be in touch to arrange the details.",
      ];
  if (b.payInPerson) {
    lines.push("Payment is handled in person at the studio.");
  } else if (b.quoteRequired) {
    lines.push(
      "Your deposit counts toward the final price. We'll email your quote before any work starts.",
    );
  } else if (balance) {
    lines.push(
      b.when
        ? `The remaining ${money(b, balance)} is due by your session. You can pay it online any time from your bookings.`
        : `The remaining ${money(b, balance)} is due once the work is delivered. We'll email you when it's ready.`,
    );
  }
  return render(
    b.when ? `You're booked: ${b.service}` : `Request received: ${b.service}`,
    b,
    {
      lines,
      rows: summaryRows(b),
      button: { label: "View my bookings", url: b.bookingsUrl },
      footnote: {
        text: "Need to cancel or reschedule? Let us know at least 1 hour before your session starts.",
        label: "Cancellation policy",
        url: new URL("/terms#3-cancellations", b.bookingsUrl).toString(),
      },
    },
  );
}

/** A payment after the first one: a balance paid online or marked paid by staff. */
export function paymentReceiptEmail(
  b: EmailBooking,
  amountCents: number,
  how: string,
  receiptUrl: string | null,
): Email {
  const balance = balanceOf(b);
  return render(`Payment received: ${money(b, amountCents)}`, b, {
    lines: [
      `Thanks, we received ${money(b, amountCents)} (${how}).`,
      balance ? `${money(b, balance)} is still to pay.` : "You're all paid up.",
    ],
    rows: summaryRows(b),
    button: receiptUrl
      ? { label: "View your receipt", url: receiptUrl }
      : balance
        ? { label: `Pay ${money(b, balance)}`, url: b.payUrl }
        : undefined,
  });
}

/** Staff set the final price on quote-priced work. */
export function quoteReadyEmail(b: EmailBooking): Email {
  const balance = balanceOf(b);
  return render(`Your quote is ready: ${b.service}`, b, {
    lines: [
      `Your quote for ${b.service} is ${money(b, b.totalCents)}.`,
      balance
        ? `Your ${money(b, b.paidCents)} deposit counts toward it, so ${money(b, balance)} is left to pay.`
        : `Your ${money(b, b.paidCents)} deposit covers it in full. Nothing else to pay.`,
    ],
    rows: [
      ["Service", b.service],
      ["Quote", money(b, b.totalCents)],
      ["Deposit paid", `-${money(b, b.paidCents)}`],
      ["Remaining balance", money(b, balance)],
    ],
    button: balance
      ? { label: `Pay ${money(b, balance)}`, url: b.payUrl }
      : undefined,
  });
}

/** Staff ask for the balance, e.g. when a final master is delivered. */
export function balanceRequestEmail(b: EmailBooking): Email {
  const balance = balanceOf(b);
  return render(`Your balance is ready to pay: ${money(b, balance)}`, b, {
    lines: [
      b.when
        ? `Here's the remaining balance for your ${sessionName(b.service)}.`
        : `Your ${b.service} is done. Here's the remaining balance.`,
      `You can pay ${money(b, balance)} securely online.`,
    ],
    rows: summaryRows(b),
    button: { label: `Pay ${money(b, balance)}`, url: b.payUrl },
  });
}

/** Final files are unlocked and waiting in My bookings. */
export function filesReadyEmail(b: EmailBooking): Email {
  return render(`Your files are ready: ${b.service}`, b, {
    lines: [
      `Your final files for ${b.service} are ready to download.`,
      "Save them somewhere safe: to keep space free for everyone, files are removed from the site 3 days after you first download them, and after 90 days at the latest.",
    ],
    rows: [
      ["Service", b.service],
      ...(b.when ? ([["When", b.when]] as [string, string][]) : []),
    ],
    button: { label: "Download your files", url: `${b.bookingsUrl}#files` },
  });
}

/** The day before a session. */
export function sessionReminderEmail(b: EmailBooking): Email {
  const balance = balanceOf(b);
  return render(`Reminder: ${b.service} ${b.when ?? ""}`.trim(), b, {
    lines: [
      `Just a reminder that your ${sessionName(b.service)} is ${b.when}.`,
      b.payInPerson
        ? "Payment is handled in person at the studio. See you soon."
        : balance
          ? `${money(b, balance)} is due by your session. Pay online ahead of time to skip it on the day.`
          : "You're all paid up. See you soon.",
    ],
    rows: summaryRows(b),
    button: balance
      ? { label: `Pay ${money(b, balance)}`, url: b.payUrl }
      : undefined,
  });
}

export function bookingCancelledEmail(
  b: EmailBooking,
  reason: string | null,
): Email {
  const rows: [string, string][] = [["Service", b.service]];
  if (b.when) rows.push(["When", b.when]);
  if (b.paidCents > 0) rows.push(["Paid", money(b, b.paidCents)]);
  return render(`Cancelled: ${b.service}${b.when ? ` ${b.when}` : ""}`, b, {
    lines: [
      `Your ${b.when ? sessionName(b.service) : `${b.service} booking`} has been cancelled.`,
      ...(reason ? [reason] : []),
      b.paidCents > 0
        ? "Any refund you're owed goes back to the card you paid with. We'll be in touch if we need anything from you."
        : "You haven't been charged.",
    ],
    rows,
    button: {
      label: "Book another time",
      url: new URL("/book", b.bookingsUrl).toString(),
    },
    footnote: {
      text: "How refunds work:",
      label: "Cancellation policy",
      url: new URL("/terms#3-cancellations", b.bookingsUrl).toString(),
    },
  });
}
