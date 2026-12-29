import "server-only";
import { createDecipheriv, createHash, createHmac } from "node:crypto";
import { safeEqual } from "../crypto";
import { serverEnv } from "../env";

export type LarkChannel = "bookings" | "finance" | "schedule";

export interface LarkCard {
  config?: { wide_screen_mode?: boolean };
  header: { template: string; title: { tag: "plain_text"; content: string } };
  elements: unknown[];
}

/**
 * Each channel is a Lark group with a custom bot. Finance and schedule fall
 * back to the bookings channel so a single webhook is enough to get started.
 */
function channelConfig(channel: LarkChannel): {
  url?: string;
  secret?: string;
} {
  const pick = (name: string) => ({
    url: process.env[`LARK_${name}_WEBHOOK_URL`],
    secret: process.env[`LARK_${name}_WEBHOOK_SECRET`],
  });
  const own = pick(channel.toUpperCase());
  return own.url ? own : pick("BOOKINGS");
}

/** Signature for custom bots with "signature verification" switched on. */
export function signBotRequest(timestamp: number, secret: string): string {
  return createHmac("sha256", `${timestamp}\n${secret}`)
    .update("")
    .digest("base64");
}

/** Posts a card to a channel's custom bot. Returns false if unconfigured. */
export async function postCard(
  channel: LarkChannel,
  card: LarkCard,
): Promise<boolean> {
  const { url, secret } = channelConfig(channel);
  if (!url) {
    console.warn(
      `[lark] no webhook configured for "${channel}"; message skipped`,
    );
    return false;
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...(secret
        ? {
            timestamp: String(timestamp),
            sign: signBotRequest(timestamp, secret),
          }
        : {}),
      msg_type: "interactive",
      card,
    }),
    cache: "no-store",
  });
  // Lark reports most failures as HTTP 200 with a non-zero `code`.
  const json = await res.json().catch(() => ({}));
  if (!res.ok || (json.code ?? 0) !== 0) {
    throw new Error(
      `Lark webhook failed (${res.status}): ${json.msg ?? "unknown error"}`,
    );
  }
  return true;
}

// ---------------------------------------------------------------------------
// Open Platform app (tenant token): used for Base records and message replies
// ---------------------------------------------------------------------------
let cachedToken: { value: string; expiresAt: number } | null = null;

async function tenantAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt - Date.now() > 60_000)
    return cachedToken.value;
  const { appId, appSecret, baseUrl } = serverEnv.lark;
  if (!appId || !appSecret)
    throw new Error("LARK_APP_ID / LARK_APP_SECRET are not configured");

  const res = await fetch(
    `${baseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
      cache: "no-store",
    },
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.code !== 0) {
    throw new Error(`Lark auth failed: ${json.msg ?? res.status}`);
  }
  cachedToken = {
    value: json.tenant_access_token,
    expiresAt: Date.now() + json.expire * 1000,
  };
  return cachedToken.value;
}

export const larkAppConfigured = () =>
  !!(serverEnv.lark.appId && serverEnv.lark.appSecret);

export async function larkApi<T = unknown>(
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(`${serverEnv.lark.baseUrl}/open-apis${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tenantAccessToken()}`,
      "content-type": "application/json; charset=utf-8",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.code !== 0) {
    throw new Error(`Lark API ${path} failed: ${json.msg ?? res.status}`);
  }
  return json.data as T;
}

// ---------------------------------------------------------------------------
// Inbound event verification
// ---------------------------------------------------------------------------

/** Events are AES-256-CBC encrypted when an Encrypt Key is set on the app. */
export function decryptEvent(encrypted: string, encryptKey: string): string {
  const key = createHash("sha256").update(encryptKey).digest();
  const buf = Buffer.from(encrypted, "base64");
  const decipher = createDecipheriv("aes-256-cbc", key, buf.subarray(0, 16));
  return Buffer.concat([
    decipher.update(buf.subarray(16)),
    decipher.final(),
  ]).toString("utf8");
}

/** X-Lark-Signature = sha256(timestamp + nonce + encryptKey + rawBody), hex. */
export function verifyEventSignature(
  rawBody: string,
  headers: {
    timestamp: string | null;
    nonce: string | null;
    signature: string | null;
  },
  encryptKey: string,
): boolean {
  if (!headers.timestamp || !headers.nonce || !headers.signature) return false;
  const expected = createHash("sha256")
    .update(headers.timestamp + headers.nonce + encryptKey + rawBody)
    .digest("hex");
  return safeEqual(headers.signature, expected);
}
