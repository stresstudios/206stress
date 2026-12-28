import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Finishes a sign-in that left the site: an emailed link, Google sign-in,
 * connecting Google to an existing account, or confirming a new email
 * (all PKCE code exchanges). New accounts are normally sent on to passkey
 * setup via `next`.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  // Only same-site relative paths, to prevent open redirects.
  const nextParam = searchParams.get("next") ?? "/";
  const next = /^\/(?!\/)/.test(nextParam) ? nextParam : "/";
  const fromAccount = next.startsWith("/account?") || next === "/account";

  const fail = (reason: string) =>
    NextResponse.redirect(
      fromAccount
        ? `${origin}/account?auth_error=${encodeURIComponent(reason)}#sign-in`
        : `${origin}/login?error=${encodeURIComponent(reason)}`,
    );

  // Google (or Supabase) reports a refusal or failure in the query string.
  const providerError = searchParams.get("error_code") ?? searchParams.get("error");
  if (providerError) return fail(providerError);

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${origin}${next}`);
    return fail(("code" in error && error.code) || "link_invalid");
  }
  return fail("link_invalid");
}
