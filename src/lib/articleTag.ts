/**
 * اسلاگ تگ‌های مقالات — ماژول خالص (بدون "use client") تا در سرور و کلاینت قابل استفاده باشد.
 * تگ‌های داغ مشهد اسلاگ ثابت دارند؛ بقیه با نویسه‌گردانی ساده فارسی→لاتین ساخته می‌شوند.
 */

const TAG_SLUG_MAP: Record<string, string> = {
  "طرقبه و شاندیز": "torghabeh-shandiz",
  "بینالود و اسکی": "binalud-ski",
  "اجاره ویلا در مشهد": "villa-rent-mashhad",
  "تفریحات خانوادگی مشهد": "mashhad-family-fun",
  "طرقبه": "torghabeh",
  "شاندیز": "shandiz",
  "بینالود": "binalud",
  "کوهسنگی": "kohsangi",
  "مشهد": "mashhad",
  "سفر به مشهد": "mashhad-travel",
  "زیارت مشهد": "mashhad-ziarat",
  "حرم مطهر رضوی": "haram-razavi",
  "جاهای دیدنی مشهد": "mashhad-attractions",
  "اقامتگاه مشهد": "mashhad-stay",
  "رزرو ویلا مشهد": "mashhad-villa-booking",
  "ویلا طرقبه": "torghabeh-villa",
  "ویلا شاندیز": "shandiz-villa",
  "اسکی بینالود": "binalud-ski-resort",
  "سفر زمستانی": "winter-travel",
  "بهترین زمان سفر": "best-travel-time",
  "سفر با کودکان": "travel-with-kids",
  "آکواریوم مشهد": "mashhad-aquarium",
  "پارک ملت": "mellat-park",
  "بازار رضا": "reza-bazaar",
  "خرید در مشهد": "mashhad-shopping",
  "سوغات مشهد": "mashhad-souvenirs",
  "زعفران": "saffron",
  "نیشابور": "neyshabur",
  "سفر یک‌روزه": "one-day-trip",
  "جاهای دیدنی نیشابور": "neyshabur-attractions",
  "غذای محلی مشهد": "mashhad-local-food",
  "رستوران‌های مشهد": "mashhad-restaurants",
  "رستوران‌های شاندیز": "shandiz-restaurants",
  "گشت یک‌روزه": "one-day-tour",
  "ویلا یا هتل": "villa-vs-hotel",
  "راهنمای سفر": "travel-guide",
};

/** نویسه‌گردانی ساده فارسی→لاتین برای تگ‌های ناشناخته */
const TRANSLIT: Record<string, string> = {
  "ا": "a", "آ": "a", "أ": "a", "إ": "e", "ب": "b", "پ": "p", "ت": "t", "ث": "s",
  "ج": "j", "چ": "ch", "ح": "h", "خ": "kh", "د": "d", "ذ": "z", "ر": "r", "ز": "z",
  "ژ": "zh", "س": "s", "ش": "sh", "ص": "s", "ض": "z", "ط": "t", "ظ": "z", "ع": "a",
  "غ": "gh", "ف": "f", "ق": "gh", "ک": "k", "گ": "g", "ل": "l", "م": "m", "ن": "n",
  "و": "v", "ه": "h", "ی": "i", "ئ": "i", "ء": "", "ة": "h", "ۀ": "h",
};

export function articleTagSlug(name: string): string {
  const clean = name.normalize("NFC").replace(/[يى]/g, "ی").replace(/ك/g, "ک").trim();
  if (TAG_SLUG_MAP[clean]) return TAG_SLUG_MAP[clean];
  if (TAG_SLUG_MAP[clean.replace(/\u200c/g, " ")]) return TAG_SLUG_MAP[clean.replace(/\u200c/g, " ")];
  const latin = [...clean.replace(/\u200c/g, "-")]
    .map((ch) => (TRANSLIT[ch] ?? (/[\s_-]+/.test(ch) ? "-" : /[A-Za-z0-9]/.test(ch) ? ch : "")))
    .join("")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return latin || `tag-${Math.abs(hashStr(clean)).toString(36).slice(0, 8)}`;
}

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

/** نام لاتین تگ → نام فارسی (برای صفحات تگ) */
export function articleTagFaName(slug: string): string | null {
  for (const [fa, en] of Object.entries(TAG_SLUG_MAP)) {
    if (en === slug) return fa;
  }
  return null;
}
