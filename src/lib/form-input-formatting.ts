const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export function normalizeNumericDigits(value: string): string {
  let output = "";
  for (const char of value) {
    const persian = PERSIAN_DIGITS.indexOf(char);
    const arabic = ARABIC_DIGITS.indexOf(char);
    if (persian >= 0) output += String(persian);
    else if (arabic >= 0) output += String(arabic);
    else if (char >= "0" && char <= "9") output += char;
  }
  return output;
}

export function toPersianDigits(value: string): string {
  return value.replace(/[0-9٠-٩]/g, (digit) => {
    const arabic = ARABIC_DIGITS.indexOf(digit);
    if (arabic >= 0) return PERSIAN_DIGITS[arabic];
    return PERSIAN_DIGITS[Number(digit)];
  });
}

export function formatCurrencyDigits(value: string): string {
  const digits = normalizeNumericDigits(value);
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return toPersianDigits(grouped);
}

export function caretAfterDigitCount(formatted: string, count: number): number {
  if (count <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < formatted.length; index += 1) {
    if (/[۰-۹]/.test(formatted[index])) seen += 1;
    if (seen >= count) return index + 1;
  }
  return formatted.length;
}

export function normalizeTimeInput(value: string): string {
  return value
    .replace(/[۰-۹٠-٩]/g, (char) => {
      const persian = PERSIAN_DIGITS.indexOf(char);
      if (persian >= 0) return String(persian);
      return String(ARABIC_DIGITS.indexOf(char));
    })
    .replace(/[^0-9:]/g, "")
    .slice(0, 5);
}

export function isValidTime24Hour(value: string): boolean {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}
