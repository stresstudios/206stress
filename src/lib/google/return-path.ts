/** Pages that can start a Google Calendar connection and get sent back to. */
const RETURN_PATHS = ["/account", "/admin", "/dashboard"] as const;
export type ReturnPath = (typeof RETURN_PATHS)[number];

export const safeReturnPath = (value: string | null | undefined): ReturnPath =>
  RETURN_PATHS.find((p) => p === value) ?? "/account";
