import "server-only";
import { serverEnv } from "../env";
import type { Email } from "./templates";

/** True when RESEND_API_KEY and EMAIL_FROM are set. */
export const emailConfigured = () =>
  !!(serverEnv.resendApiKey && serverEnv.emailFrom);

/**
 * Sends one email through Resend. Returns false (and sends nothing) when
 * email is not configured. `idempotencyKey` lets Resend drop a retry of the
 * same message.
 */
export async function sendEmail(
  to: string,
  email: Email,
  idempotencyKey: string,
): Promise<boolean> {
  if (!emailConfigured()) {
    console.warn(
      "[email] RESEND_API_KEY / EMAIL_FROM not set; email skipped:",
      email.subject,
    );
    return false;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${serverEnv.resendApiKey}`,
      "content-type": "application/json",
      "idempotency-key": idempotencyKey.slice(0, 256),
    },
    body: JSON.stringify({
      from: serverEnv.emailFrom,
      to: [to],
      reply_to: serverEnv.emailReplyTo || undefined,
      subject: email.subject,
      html: email.html,
      text: email.text,
    }),
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Resend failed (${res.status}): ${body.slice(0, 300)}`);
  }
  return true;
}
