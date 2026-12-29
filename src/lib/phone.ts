/**
 * Phone numbers in E.164 (+15551234567), the format Supabase Auth expects.
 * Ten digits, or eleven starting with 1, are read as US/Canada numbers;
 * anything else must be typed with its "+" country code.
 */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) {
    return digits.length >= 8 && digits.length <= 15 && !digits.startsWith("0")
      ? `+${digits}`
      : null;
  }
  if (digits.length === 10 && !/^[01]/.test(digits)) return `+1${digits}`;
  if (
    digits.length === 11 &&
    digits.startsWith("1") &&
    !/^[01]/.test(digits.slice(1))
  )
    return `+${digits}`;
  return null;
}

/** "+15551234567" -> "(555) 123-4567"; other countries are left as typed. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}
