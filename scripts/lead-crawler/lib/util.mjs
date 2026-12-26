/**
 * Small shared utilities for the lead crawler.
 */
export const TEHRAN_TZ = 'Asia/Tehran';

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Today's date (YYYY-MM-DD) in Tehran local time — used for the per-day folder. */
export function tehranToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TEHRAN_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** HHmm stamp in Tehran local time — used for unique file names. */
export function tehranStamp() {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TEHRAN_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date()).replace(':', '');
}

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** Convert Persian/Arabic digits to ASCII digits. */
export function faToEnDigits(str) {
  if (!str) return str;
  let out = '';
  for (const ch of String(str)) {
    const fi = FA_DIGITS.indexOf(ch);
    const ai = AR_DIGITS.indexOf(ch);
    if (fi >= 0) out += String(fi);
    else if (ai >= 0) out += String(ai);
    else out += ch;
  }
  return out;
}

/** Parse a Persian price text like "۱٬۲۰۰ میلیون تومان" or "300000000" into a number when possible. */
export function priceToNumber(priceText) {
  if (priceText == null) return null;
  let s = faToEnDigits(String(priceText)).replace(/٬/g, ',').replace(/,/g, '');
  s = s.trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  const m = s.match(/^([\d.]+)\s*(میلیارد|میلیون|هزار)?/);
  if (!m) return null;
  let n = Number(m[1]);
  if (Number.isNaN(n)) return null;
  if (m[2] === 'میلیارد') n *= 1_000_000_000;
  else if (m[2] === 'میلیون') n *= 1_000_000;
  else if (m[2] === 'هزار') n *= 1000;
  return Math.round(n);
}

/** File extension guess from a URL. */
export function extFromUrl(url) {
  const m = String(url).toLowerCase().match(/\.(jpe?g|png|webp|gif|avif)(?:[?#]|$)/);
  return m ? `.${m[1]}` : '.jpg';
}

/** Make a string safe for use inside a file name (keeps the unique ad code readable). */
export function sanitizeForFile(str) {
  return String(str || '').replace(/[^\w.-]+/g, '-').slice(0, 80);
}

/** Iranian mobile / phone normalization: returns a list of normalized phones found in text. */
export function extractPhones(text) {
  if (!text) return [];
  const s = faToEnDigits(String(text));
  const found = new Set();
  const re = /(?:\+98|0098|98|0)?9\d{2}[-\s]?\d{3}[-\s]?\d{4}|\d{3,4}[-\s]?\d{8}/g;
  for (const raw of s.match(re) || []) {
    let p = raw.replace(/[-\s]/g, '');
    if (p.startsWith('+98')) p = '0' + p.slice(3);
    else if (p.startsWith('0098')) p = '0' + p.slice(4);
    else if (p.startsWith('98') && p.length === 12) p = '0' + p.slice(2);
    else if (p.length === 10 && p.startsWith('9')) p = '0' + p;
    // keep only plausible Iranian numbers
    if (/^0\d{10}$/.test(p) || /^0\d{8,10}$/.test(p)) found.add(p);
  }
  return [...found];
}
