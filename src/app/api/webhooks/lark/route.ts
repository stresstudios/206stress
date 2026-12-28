import { after, NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { publicEnv, serverEnv } from "@/lib/env";
import { decryptEvent, larkApi, larkAppConfigured, verifyEventSignature } from "@/lib/lark/client";
import { scheduleCard } from "@/lib/team-alerts";
import { longDate, sessionsOn } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/server";
import { addDays, dateInTz } from "@/lib/time";

interface LarkEnvelope {
  // URL verification handshake
  type?: string;
  challenge?: string;
  token?: string;
  // Event v2
  schema?: string;
  header?: { event_id: string; event_type: string; token: string };
  event?: {
    message?: { message_id: string; message_type: string; content: string };
  };
}

/**
 * POST /api/webhooks/lark
 *
 * Event subscription endpoint for the Stress Studios Lark app. Handles the
 * URL verification handshake and one command: mention the bot with
 * "schedule" (or "schedule tomorrow") and it replies with the day's sessions.
 *
 * Outbound posts (confirmations, receipts, reminders) do not come through
 * here; see src/lib/team-alerts.ts.
 */
export async function POST(request: NextRequest) {
  const { encryptKey, verificationToken } = serverEnv.lark;
  if (!encryptKey && !verificationToken) {
    return NextResponse.json({ error: "lark_events_not_configured" }, { status: 503 });
  }

  const rawBody = await request.text();
  let envelope: LarkEnvelope;
  try {
    const outer = JSON.parse(rawBody) as { encrypt?: string };
    if (outer.encrypt) {
      if (!encryptKey) return NextResponse.json({ error: "unexpected_encryption" }, { status: 400 });
      envelope = JSON.parse(decryptEvent(outer.encrypt, encryptKey));
    } else if (encryptKey) {
      // With an Encrypt Key configured, plaintext cannot be from Lark.
      return NextResponse.json({ error: "encryption_required" }, { status: 401 });
    } else {
      envelope = outer as LarkEnvelope;
    }
  } catch {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  }

  // Authenticity. The handshake request is unsigned, but when encrypted it
  // could only have been produced by someone holding the Encrypt Key.
  const isHandshake = envelope.type === "url_verification";
  if (encryptKey && !isHandshake) {
    const ok = verifyEventSignature(
      rawBody,
      {
        timestamp: request.headers.get("x-lark-request-timestamp"),
        nonce: request.headers.get("x-lark-request-nonce"),
        signature: request.headers.get("x-lark-signature"),
      },
      encryptKey,
    );
    if (!ok) return NextResponse.json({ error: "invalid_signature" }, { status: 401 });
  }
  if (verificationToken) {
    const token = envelope.header?.token ?? envelope.token ?? "";
    if (!safeEqual(token, verificationToken)) {
      return NextResponse.json({ error: "invalid_token" }, { status: 401 });
    }
  }

  if (isHandshake) {
    return NextResponse.json({ challenge: envelope.challenge });
  }

  const header = envelope.header;
  if (!header?.event_id) return NextResponse.json({ ok: true, ignored: true });

  const admin = createAdminClient();
  const { error: seenErr } = await admin
    .from("webhook_events")
    .insert({ provider: "lark", event_id: header.event_id, event_type: header.event_type });
  if (seenErr) {
    // Duplicate delivery, or our ledger is down; either way do not reprocess.
    return NextResponse.json({ ok: true, duplicate: seenErr.code === "23505" });
  }

  const message = envelope.event?.message;
  if (header.event_type === "im.message.receive_v1" && message?.message_type === "text") {
    let text = "";
    try {
      text = String(JSON.parse(message.content).text ?? "").toLowerCase();
    } catch {
      // Not JSON; leave text empty and ignore the message.
    }
    if (/\bschedule\b/.test(text) && larkAppConfigured()) {
      // Lark expects an answer within three seconds, so reply afterwards.
      after(async () => {
        try {
          const today = dateInTz(new Date(), publicEnv.studioTimezone);
          const date = text.includes("tomorrow") ? addDays(today, 1) : today;
          const sessions = await sessionsOn(admin, date);
          await larkApi("POST", `/im/v1/messages/${message.message_id}/reply`, {
            msg_type: "interactive",
            content: JSON.stringify(scheduleCard(`Schedule for ${longDate(date)}`, sessions)),
          });
        } catch (err) {
          console.error("[lark webhook] schedule reply failed", err);
        }
      });
    }
  }

  return NextResponse.json({ ok: true });
}
