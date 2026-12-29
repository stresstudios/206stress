/**
 * Central, lazily validated environment access. Getters throw on first use
 * rather than at import time so `next build` works without secrets present.
 */
function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

// NEXT_PUBLIC_* values must be referenced statically to be inlined client-side.
export const publicEnv = {
  get supabaseUrl() {
    return required(
      "NEXT_PUBLIC_SUPABASE_URL",
      process.env.NEXT_PUBLIC_SUPABASE_URL,
    );
  },
  get supabaseKey() {
    return required(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    );
  },
  get squareApplicationId() {
    return required(
      "NEXT_PUBLIC_SQUARE_APPLICATION_ID",
      process.env.NEXT_PUBLIC_SQUARE_APPLICATION_ID,
    );
  },
  get squareLocationId() {
    return required(
      "NEXT_PUBLIC_SQUARE_LOCATION_ID",
      process.env.NEXT_PUBLIC_SQUARE_LOCATION_ID,
    );
  },
  get squareEnvironment(): "sandbox" | "production" {
    return process.env.NEXT_PUBLIC_SQUARE_ENVIRONMENT === "production"
      ? "production"
      : "sandbox";
  },
  get studioTimezone() {
    return process.env.NEXT_PUBLIC_STUDIO_TIMEZONE || "America/Los_Angeles";
  },
};

/** Shown as the location on sessions added to clients' calendars. */
export const studioAddress = () =>
  process.env.STUDIO_ADDRESS ||
  "Stress Studios, 918 S Horton St STE 809, Seattle, WA";

/**
 * Square settings for the card form, or null when online payment isn't fully
 * set up yet (public IDs plus the server-side keys that take the charge and
 * record it). Pages use this to show a notice instead of a broken form.
 */
export function squareConfig(): {
  applicationId: string;
  locationId: string;
  environment: "sandbox" | "production";
} | null {
  const applicationId = process.env.NEXT_PUBLIC_SQUARE_APPLICATION_ID;
  const locationId = process.env.NEXT_PUBLIC_SQUARE_LOCATION_ID;
  if (
    !applicationId ||
    !locationId ||
    !process.env.SQUARE_ACCESS_TOKEN ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return null;
  }
  return {
    applicationId,
    locationId,
    environment: publicEnv.squareEnvironment,
  };
}

export const serverEnv = {
  get appUrl() {
    return required("APP_URL", process.env.APP_URL).replace(/\/$/, "");
  },
  get supabaseServiceRoleKey() {
    return required(
      "SUPABASE_SERVICE_ROLE_KEY",
      process.env.SUPABASE_SERVICE_ROLE_KEY,
    );
  },
  /** 32 random bytes, base64. Encrypts Google tokens and signs OAuth state. */
  get tokenEncryptionKey() {
    return required("TOKEN_ENCRYPTION_KEY", process.env.TOKEN_ENCRYPTION_KEY);
  },
  get googleClientId() {
    return required("GOOGLE_CLIENT_ID", process.env.GOOGLE_CLIENT_ID);
  },
  get googleClientSecret() {
    return required("GOOGLE_CLIENT_SECRET", process.env.GOOGLE_CLIENT_SECRET);
  },
  get squareAccessToken() {
    return required("SQUARE_ACCESS_TOKEN", process.env.SQUARE_ACCESS_TOKEN);
  },
  get squareWebhookSignatureKey() {
    return required(
      "SQUARE_WEBHOOK_SIGNATURE_KEY",
      process.env.SQUARE_WEBHOOK_SIGNATURE_KEY,
    );
  },
  /** Must match the notification URL registered in Square byte for byte. */
  get squareWebhookUrl() {
    return (
      process.env.SQUARE_WEBHOOK_URL ||
      `${serverEnv.appUrl}/api/webhooks/square`
    );
  },
  get squareApiVersion() {
    return process.env.SQUARE_API_VERSION || "2025-01-23";
  },
  get cronSecret() {
    return required("CRON_SECRET", process.env.CRON_SECRET);
  },
  /** Resend (resend.com) API key for customer emails. Unset = emails skipped. */
  get resendApiKey() {
    return process.env.RESEND_API_KEY;
  },
  /** Sender, e.g. "Stress Studios <bookings@stressstudios.com>" on a domain verified in Resend. */
  get emailFrom() {
    return process.env.EMAIL_FROM;
  },
  /** Where customer replies go, e.g. the studio's inbox. Optional. */
  get emailReplyTo() {
    return process.env.EMAIL_REPLY_TO;
  },
  /** Discord channel webhook for new bookings. Server-only; never NEXT_PUBLIC. */
  get discordWebhookUrl() {
    return process.env.DISCORD_WEBHOOK_URL;
  },
  lark: {
    /** https://open.larksuite.com for Lark, https://open.feishu.cn for Feishu. */
    get baseUrl() {
      return (
        process.env.LARK_BASE_URL || "https://open.larksuite.com"
      ).replace(/\/$/, "");
    },
    get appId() {
      return process.env.LARK_APP_ID;
    },
    get appSecret() {
      return process.env.LARK_APP_SECRET;
    },
    get verificationToken() {
      return process.env.LARK_VERIFICATION_TOKEN;
    },
    get encryptKey() {
      return process.env.LARK_ENCRYPT_KEY;
    },
    get bitableAppToken() {
      return process.env.LARK_BITABLE_APP_TOKEN;
    },
    get bitableTableId() {
      return process.env.LARK_BITABLE_TABLE_ID;
    },
  },
};
