/** The number as WhatsApp needs it. Egyptian numbers may be written without 20. */
export function whatsappNumber(phone: string | null | undefined) {
  const written = (phone ?? "").trim();
  const digits = written.replace(/\D/g, "").replace(/^00/, "");
  if (/^01\d{9}$/.test(digits)) return `2${digits}`;
  // Any other local number has no country, so a link would open the wrong person.
  if (digits.startsWith("0") || !/^\d{10,15}$/.test(digits)) return null;
  return written.startsWith("+") ||
    written.startsWith("00") ||
    /^201\d{9}$/.test(digits)
    ? digits
    : null;
}
