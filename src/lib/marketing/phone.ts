/**
 * Iranian mobile-number validation, normalization and masking.
 *
 * Accepts the common Iranian entry formats and normalizes to E.164-ish
 * `+989XXXXXXXXX`:
 *   09123456789 | 9123456789 | +989123456789 | 00989123456789 |
 *   ۰۹۱۲۳۴۵۶۷۸۹ (Persian digits) | "0912 345 6789" (spaces/dashes)
 *
 * Operator prefixes: 910, 911, 912, 913, 914, 915, 916, 917, 918, 919,
 * 990, 991, 992, 993, 994, 995, 996 (MCI / Irancell / Taliya / …).
 *
 * Persian/Arabic digits are converted first, then separators are stripped.
 */

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export function toEnglishDigits(input: string): string {
  let out = "";
  for (const ch of input ?? "") {
    const p = PERSIAN_DIGITS.indexOf(ch);
    if (p >= 0) { out += String(p); continue; }
    const a = ARABIC_DIGITS.indexOf(ch);
    if (a >= 0) { out += String(a); continue; }
    out += ch;
  }
  return out;
}

/** Valid Iranian mobile after normalization: +98 + 9 + 9 digits. */
const IRAN_MOBILE_RE = /^\+989(\d{9})$/;
/** Real Iranian mobile operator prefixes (digits 3-4 of the local 09… form):
 *  091x MCI, 092x (Taliya/…) , 093x (Irancell/Taliya), 099x (MCI/Taliya). */
const OPERATOR_PREFIXES = [
  "10", "11", "12", "13", "14", "15", "16", "17", "18", "19",
  "20", "21",
  "30", "31", "32", "33", "34", "35", "36", "37", "38", "39",
  "90", "91", "92", "93", "94", "95", "96", "97", "98", "99",
];

export function normalizeIranianMobile(raw: string): string | null {
  if (!raw) return null;
  let s = toEnglishDigits(String(raw)).trim();
  s = s.replace(/[\s\-().]/g, "");
  // drop leading country forms
  if (s.startsWith("+98")) s = "0" + s.slice(3);
  else if (s.startsWith("0098")) s = "0" + s.slice(4);
  else if (s.startsWith("98") && s.length === 12) s = "0" + s.slice(2);
  else if (s.startsWith("9") && s.length === 10) s = "0" + s;
  if (!s.startsWith("0")) return null;
  if (!/^09\d{9}$/.test(s)) return null;
  const prefix = s.slice(2, 4);
  if (!OPERATOR_PREFIXES.includes(prefix)) return null;
  return "+98" + s.slice(1);
}

export function isValidIranianMobile(raw: string): boolean {
  return normalizeIranianMobile(raw) !== null;
}

/** +989123456789 → 09123456789 (local dial format). */
export function toLocalFormat(e164: string): string {
  return e164.startsWith("+98") ? "0" + e164.slice(3) : e164;
}

/** +989123456789 → 989123456789 (SMS gateway format, e.g. Kavenegar). */
export function toGatewayFormat(e164: string): string {
  return e164.startsWith("+") ? e164.slice(1) : e164;
}

/** Privacy masking for admin tables/logs: +98 91X ****789. */
export function maskPhone(e164: string): string {
  const local = toLocalFormat(e164);
  if (local.length !== 11) return "****";
  return `${local.slice(0, 4)}*****${local.slice(-3)}`;
}
