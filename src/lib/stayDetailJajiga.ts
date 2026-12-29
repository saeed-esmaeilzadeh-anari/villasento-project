/**
 * منطق خالص صفحه جزئیات اقامتگاه — سبک ججیگا (jajiga.com/room/3221275)
 *
 * ماژول خالص (بدون "use client" و بدون وابستگی به React) تا هم از ویو، هم از
 * اسکریپت‌های تست قابل اجرا باشد. قاعده طلایی همین ریپو: هیچ عدد یا برچسبی
 * جعل نمی‌شود؛ همه ردیف‌ها از فیلدهای واقعی API اقامتگاه ساخته می‌شوند و
 * بخشی که داده واقعی ندارد نمایش داده نمی‌شود.
 *
 * نگاشت مو به مو از صفحه روم ججیگا:
 * - «مشخصات»: نوع اقامتگاه، نوع منطقه، ظرفیت، اتاق‌خواب + دست رختخواب،
 *   زیربنا، زمین و محوطه، سرویس بهداشتی، طبقه، کد اقامتگاه
 * - «ویژگی‌ها»: اقامتگاه ممتاز / رزرو فوری / مهمان‌نواز / میزبان تاییدشده
 *   (فقط وقتی داده واقعی پشتیبانی‌شان کند)
 * - «امتیازات»: فقط سه دسته واقعی دیتابیس (نظافت، صحت مطالب، مکان)
 * - «مقررات لغو رزرو»: متن سیاست واقعی همان اقامتگاه (cancelPolicy)
 */

import type { StayDetailT } from "@/lib/api";

const fa = (n: number) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);

// ───────────────────────── تب‌های چسبان ─────────────────────────

/** تب‌های ناوبری چسبان صفحه جزئیات (سبک ججیگا: تصاویر/مشخصات/نرخ/نقشه/نظرات/میزبان) */
export const STAY_SECTION_TABS = [
  { id: "gallery", label: "تصاویر" },
  { id: "specs", label: "مشخصات" },
  { id: "calendar", label: "نرخ" },
  { id: "map", label: "نقشه" },
  { id: "reviews", label: "نظرات" },
  { id: "host", label: "میزبان" },
] as const;

// ───────────────────────── مشخصات ─────────────────────────

export type StaySpecRow = { icon: string; label: string; value: string };

/** برچسب فارسی نوع منطقه واقعی (سبک «منطقه روستایی» ججیگا) */
export function regionTypeLabel(type: string | null | undefined): string {
  switch (type) {
    case "VILLAGE": return "منطقه روستایی";
    case "CITY": return "منطقه شهری";
    case "AREA": return "محله / ناحیه شهری";
    case "ROAD": return "محور و جاده گردشگری";
    case "COUNTY": return "شهرستان";
    case "DISTRICT": return "بخش";
    case "DEHESTAN": return "دهستان";
    default: return "منطقه گردشگری";
  }
}

/**
 * ردیف‌های «مشخصات» صفحه جزئیات — فقط از فیلدهای واقعی اقامتگاه.
 * هر ردیفی که داده‌اش null/صفر باشد حذف می‌شود (بدون «—» جعلی).
 */
export function staySpecRows(d: StayDetailT): StaySpecRow[] {
  const rows: StaySpecRow[] = [];

  if (d.typeLabel) rows.push({ icon: "home", label: "نوع اقامتگاه", value: d.typeLabel });
  if (d.region?.type) rows.push({ icon: "map-pin", label: "موقعیت", value: regionTypeLabel(d.region.type) });
  if (d.capacity > 0) {
    rows.push({
      icon: "users",
      label: "ظرفیت",
      value: `تا ${fa(d.capacity)} مهمان`,
    });
  }
  const bedLine = [
    d.bedrooms > 0 ? `${fa(d.bedrooms)} اتاق‌خواب` : "",
    d.beds > 0 ? `${fa(d.beds)} دست رختخواب` : "",
  ].filter(Boolean).join(" و ");
  if (bedLine) rows.push({ icon: "bed", label: "خواب", value: bedLine });
  if (d.buildArea && d.buildArea > 0) rows.push({ icon: "ruler", label: "زیربنا", value: `${fa(d.buildArea)} متر` });
  if (d.landArea && d.landArea > 0) rows.push({ icon: "trees", label: "زمین و محوطه", value: `${fa(d.landArea)} متر` });
  if (d.bathrooms > 0) rows.push({ icon: "bath", label: "سرویس بهداشتی", value: fa(d.bathrooms) });
  if (d.floors > 0) rows.push({ icon: "layers", label: "طبقه", value: fa(d.floors) });
  if (d.code) rows.push({ icon: "hash", label: "کد اقامتگاه", value: d.code });

  return rows;
}

// ───────────────────────── ویژگی‌ها ─────────────────────────

export type StayFeatureChip = { key: string; label: string };

/**
 * چیپ‌های «ویژگی‌ها» — قواعد واقعی و شفاف:
 * - isFeatured (پرچم واقعی دیتابیس) → «اقامتگاه ممتاز»
 * - instantBooking (پرچم واقعی دیتابیس) → «رزرو فوری»
 * - میانگین امتیاز واقعی ≥ ۴٫۵ با حداقل ۵ نظر تأییدشده → «مهمان‌نواز»
 * - میزبان تأییدشده (پرچم واقعی دیتابیس) → «میزبان تأییدشده»
 */
export function stayFeatureChips(d: StayDetailT): StayFeatureChip[] {
  const chips: StayFeatureChip[] = [];
  if (d.isFeatured) chips.push({ key: "featured", label: "اقامتگاه ممتاز" });
  if (d.instantBooking) chips.push({ key: "instant", label: "رزرو فوری" });
  if (d.ratingAvg >= 4.5 && d.reviewCount >= 5) chips.push({ key: "hospitable", label: "مهمان‌نواز" });
  if (d.host?.verified) chips.push({ key: "verified-host", label: "میزبان تأییدشده" });
  return chips;
}

// ───────────────────────── رزرو موفق ─────────────────────────

/**
 * خط اعتماد ججیگا («۵۰+ رزرو موفق») با تعداد واقعی رزروهای
 * تأییدشده/تکمیل‌شده. اگر هیچ رزروی ثبت نشده باشد null برمی‌گردد
 * (خط نمایش داده نمی‌شود).
 */
export function stayTrustLine(bookingsCount: number | null | undefined): string | null {
  const n = bookingsCount ?? 0;
  if (n <= 0) return null;
  return `${fa(n)} رزرو موفق`;
}

// ───────────────────────── مقررات لغو رزرو ─────────────────────────

/** توضیح کامل سیاست لغو واقعی (هم‌راستا با CANCEL_POLICY_FA سرویس رزرو) */
export function cancelPolicyDetail(key: string | null | undefined): string {
  switch (key) {
    case "FLEXIBLE":
      return "سیاست منعطف: در صورتی که رزرو تا ۲۴ ساعت قبل از تاریخ ورود لغو شود، کل مبلغ پرداختی به مهمان بازگردانده می‌شود؛ پس از آن مبلغ شب اول به‌عنوان جریمه کسر می‌شود.";
    case "STRICT":
      return "سیاست سخت‌گیرانه: لغو رزرو تا ۷ روز قبل از ورود با کسر ۵۰٪ مبلغ انجام می‌شود؛ کمتر از ۷ روز به تاریخ ورود، مبلغ اجاره بازگردانده نمی‌شود.";
    case "MODERATE":
    default:
      return "سیاست متعادل: در صورتی که رزرو حداقل ۵ روز کامل قبل از تاریخ ورود لغو گردد، کل مبلغ صورتحساب به مهمان عودت می‌شود. در غیر این‌صورت مبلغ شب اول به‌همراه ۵۰٪ شب‌های باقی‌مانده کسر می‌شود.";
  }
}

// ───────────────────────── امتیازات ─────────────────────────

export type RatingRow = { key: string; label: string; value: number };

/**
 * دسته‌های امتیاز صفحه جزئیات — فقط سه دسته واقعی دیتابیس
 * (ratingBreakdown). برچسب‌ها مطابق عناوین ججیگا: نظافت اقامتگاه /
 * صحت مطالب / مکان اقامتگاه. دسته‌ای که داده ندارد حذف می‌شود.
 */
export function ratingCategoryRows(
  breakdown: StayDetailT["ratingBreakdown"] | null | undefined,
): RatingRow[] {
  const b = breakdown ?? { cleanliness: 0, accuracy: 0, location: 0 };
  const rows: RatingRow[] = [
    { key: "cleanliness", label: "نظافت اقامتگاه", value: b.cleanliness },
    { key: "accuracy", label: "صحت مطالب", value: b.accuracy },
    { key: "location", label: "مکان اقامتگاه", value: b.location },
  ];
  return rows.filter((r) => r.value > 0);
}

// ───────────────────────── کارت‌های مشابه و میزبان ─────────────────────────

/** خط مشخصات کارت مشابه ججیگا: «۲ خوابه . ۹۷ متر . تا ۱۰ مهمان» — فقط اعداد واقعی */
export function similarSpecLine(s: {
  bedrooms?: number; buildArea?: number | null; capacity?: number;
}): string {
  const parts: string[] = [];
  if ((s.bedrooms ?? 0) > 0) parts.push(`${fa(s.bedrooms!)} خوابه`);
  if ((s.buildArea ?? 0) > 0) parts.push(`${fa(s.buildArea!)} متر`);
  if ((s.capacity ?? 0) > 0) parts.push(`تا ${fa(s.capacity!)} مهمان`);
  return parts.join(" . ");
}

/** «سایر اقامتگاه‌های عباس» + «۱ اقامتگاه» — عنوان بخش اقامتگاه‌های میزبان */
export function hostStaysHeading(hostName: string | null | undefined): string | null {
  const name = (hostName ?? "").trim();
  if (!name) return null;
  return `سایر اقامتگاه‌های ${name}`;
}

// ───────────────────────── پرسش و پاسخ رزرو (راهنمای رزرو) ─────────────────────────

/** پرسش‌های راهنمای رزرو — متن‌ها دقیقاً مطابق جریان واقعی رزرو ویلاسنتو */
export const bookingGuideFaqs: { q: string; a: string }[] = [
  {
    q: "چطور رزرو کنم؟",
    a: "در تقویم «نرخ»، تاریخ ورود و خروج را انتخاب کنید، تعداد نفرات را مشخص کنید و روی «ثبت درخواست رزرو» بزنید. اگر حساب کاربری ندارید ابتدا وارد شوید؛ سپس کد رزرو برای شما ثبت می‌شود.",
  },
  {
    q: "ثبت درخواست رزرو چه هزینه‌ای دارد؟",
    a: "ثبت درخواست رزرو رایگان است. مبلغ فقط هنگام قطعی‌کردن رزرو و پرداخت آنلاین دریافت می‌شود و ظرفیت اقامتگاه تا پایان مهلت پرداخت برای شما نگه داشته می‌شود.",
  },
  {
    q: "رزرو فوری چیست؟",
    a: "اقامتگاه‌هایی که برچسب «رزرو فوری» دارند بدون نیاز به تأیید میزبان، همان لحظه پس از پرداخت قطعی می‌شوند.",
  },
  {
    q: "اگر میزبان درخواست رزرو من را تأیید نکند چه می‌شود؟",
    a: "اگر میزبان درخواست را تأیید نکند یا مهلت پاسخ بگذرد، هیچ مبلغی از شما کسر نمی‌شود و ظرفیت تاریخ‌های دیگر آزاد است.",
  },
  {
    q: "چطور می‌توانم رزرو را لغو کنم؟",
    a: "از پنل کاربری، بخش رزروها، درخواست لغو ثبت کنید. مبلغ بازگشتی بر اساس «مقررات لغو رزرو» همان اقامتگاه محاسبه و به‌صورت آنلاین عودت می‌شود.",
  },
  {
    q: "چطور با میزبان تماس بگیرم؟",
    a: "اطلاعات تماس شما پس از قطعی‌شدن رزرو در اختیار میزبان قرار می‌گیرد. پیش از رزرو می‌توانید سؤالات را از پشتیبانی آنلاین ویلاسنتو بپرسید.",
  },
  {
    q: "چطور از پشتیبانی استفاده کنم؟",
    a: "روی دکمه «گزارش خطا» یا ویجت پشتیبانی آنلاین بزنید؛ گفتگوی شما با جزئیات همین اقامتگاه برای پشتیبانی ثبت می‌شود.",
  },
];

/** متن «ضمانت تحویل» — توصیف دقیق جریان واقعی رزرو ویلاسنتو */
export const bookingGuaranteeFa: { title: string; paragraphs: string[]; points: string[] } = {
  title: "ضمانت رزرو اقامتگاه",
  paragraphs: [
    "هنگام قطعی‌کردن رزرو، مبلغ اقامت را آنلاین و امن به ویلاسنتو پرداخت می‌کنید؛ این مبلغ پس از تحویل اقامتگاه و تأیید صحت رزرو به میزبان واریز می‌شود.",
    "پس از ثبت درخواست، کد رزرو صادر می‌شود و ظرفیت تاریخ‌های انتخابی تا پایان مهلت نمایش‌داده‌شده برای شما نگه داشته می‌شود؛ پس از پایان مهلت، درخواست نگه‌داشته‌نشده به‌صورت خودکار آزاد می‌شود.",
  ],
  points: [
    "وضعیت رزرو در هر مرحله (در انتظار پرداخت، در انتظار تأیید میزبان، قطعی‌شده) در پنل کاربری قابل پیگیری است.",
    "اگر میزبان درخواست را تأیید نکند یا ظرفیت از دست برود، مبلغی از شما کسر نمی‌شود.",
    "در صورت مغایرت اقامتگاه با آگهی، از طریق پشتیبانی آنلاین شکایت ثبت کنید؛ بررسی توسط تیم ویلاسنتو انجام می‌شود.",
  ],
};
