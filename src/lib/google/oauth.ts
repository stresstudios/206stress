import "server-only";
import { serverEnv } from "../env";

export const FREEBUSY_SCOPE =
  "https://www.googleapis.com/auth/calendar.freebusy";
export const EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";

/**
 * Staff: read busy/free blocks (never event details) and write the sessions
 * they run. Customers: only write the sessions they booked.
 */
export const calendarScopes = (staff: boolean) => [
  "openid",
  "email",
  ...(staff ? [FREEBUSY_SCOPE] : []),
  EVENTS_SCOPE,
];

export const googleRedirectUri = () =>
  `${serverEnv.appUrl}/api/google/oauth/callback`;

export function buildConsentUrl(state: string, scopes: string[]): string {
  const params = new URLSearchParams({
    client_id: serverEnv.googleClientId,
    redirect_uri: googleRedirectUri(),
    response_type: "code",
    scope: scopes.join(" "),
    // offline + consent guarantees a refresh token on every link;
    // select_account lets people connect a second Google account.
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export interface GoogleTokens {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
}

export class GoogleAuthError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function tokenRequest(
  body: Record<string, string>,
): Promise<GoogleTokens> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: serverEnv.googleClientId,
      client_secret: serverEnv.googleClientSecret,
      ...body,
    }),
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new GoogleAuthError(
      json.error ?? "token_error",
      json.error_description ?? `Google token endpoint returned ${res.status}`,
    );
  }
  return json as GoogleTokens;
}

export const exchangeCode = (code: string) =>
  tokenRequest({
    code,
    grant_type: "authorization_code",
    redirect_uri: googleRedirectUri(),
  });

export const refreshAccessToken = (refreshToken: string) =>
  tokenRequest({ refresh_token: refreshToken, grant_type: "refresh_token" });

export async function revokeToken(token: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
    cache: "no-store",
  }).catch(() => undefined);
}

/**
 * Reads the email claim from an ID token. The token came straight from
 * Google's token endpoint over TLS, so its signature needs no re-checking.
 */
export function emailFromIdToken(idToken: string | undefined): string | null {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    return typeof claims.email === "string" ? claims.email : null;
  } catch {
    return null;
  }
}
