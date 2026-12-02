/**
 * Listing completion score (Phase 1 — listing quality).
 *
 * Pure, explainable heuristic: every criterion has a weight and a Persian
 * label. The score is COMPUTED on read — it is never stored, so it can never
 * drift from the actual listing content. It is advisory: it never blocks
 * publishing (the existing server-side validation stays authoritative).
 */

export type ScoreInput = {
  title?: string | null;
  description?: string | null;
  imageCount?: number;
  hasVideo?: boolean;
  hasTour?: boolean;
  lat?: number | null;
  lng?: number | null;
  landArea?: number | null;
  buildArea?: number | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  buildYear?: number | null;
  documentStatus?: string | null;
  transactionType?: string | null;
  salePrice?: number | null;
  rahnAmount?: number | null;
  rentAmount?: number | null;
  amenityCount?: number;
  amenitiesExtra?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  hasLocation?: boolean; // city/region resolved
};

export type ScoreResult = {
  score: number; // 0..100
  missing: { key: string; label: string }[];
};

type Criterion = {
  key: string;
  label: string;
  weight: number;
  test: (p: ScoreInput) => boolean;
};

const CRITERIA: Criterion[] = [
  { key: "title", label: "عنوان گویا (حداقل ۱۰ نویسه)", weight: 5, test: (p) => (p.title ?? "").trim().length >= 10 },
  { key: "description", label: "توضیح کامل (حداقل ۱۲۰ نویسه)", weight: 15, test: (p) => (p.description ?? "").trim().length >= 120 },
  { key: "images", label: "حداقل یک تصویر واقعی", weight: 10, test: (p) => (p.imageCount ?? 0) >= 1 },
  { key: "images3", label: "حداقل سه تصویر برای نمایش بهتر", weight: 5, test: (p) => (p.imageCount ?? 0) >= 3 },
  { key: "video", label: "ویدئو یا تور مجازی ملک", weight: 5, test: (p) => !!p.hasVideo || !!p.hasTour },
  { key: "geo", label: "موقعیت روی نقشه (عرض/طول جغرافیایی)", weight: 10, test: (p) => p.lat != null && p.lng != null },
  { key: "area", label: "مساحت زمین یا بنا", weight: 10, test: (p) => (p.landArea ?? 0) > 0 || (p.buildArea ?? 0) > 0 },
  { key: "rooms", label: "تعداد اتاق/سرویس (به‌جز زمین خالی)", weight: 5, test: (p) => (p.bedrooms ?? 0) > 0 || (p.bathrooms ?? 0) > 0 || ((p.landArea ?? 0) > 0 && (p.buildArea ?? 0) === 0) },
  { key: "year", label: "سال ساخت", weight: 5, test: (p) => (p.buildYear ?? 0) > 0 },
  { key: "doc", label: "وضعیت سند مشخص", weight: 5, test: (p) => !!p.documentStatus && p.documentStatus !== "WITHOUT_DOC" },
  {
    key: "price",
    label: "قیمت متناسب با نوع معامله",
    weight: 15,
    test: (p) => {
      switch (p.transactionType) {
        case "SALE": return (p.salePrice ?? 0) > 0;
        case "RAHN": return (p.rahnAmount ?? 0) > 0;
        case "RAHN_RENT": return (p.rahnAmount ?? 0) > 0 || (p.rentAmount ?? 0) > 0;
        case "RENT": return (p.rentAmount ?? 0) > 0;
        case "STAY": return (p.rentAmount ?? 0) > 0 || (p.salePrice ?? 0) > 0;
        default: return (p.salePrice ?? 0) > 0 || (p.rahnAmount ?? 0) > 0 || (p.rentAmount ?? 0) > 0;
      }
    },
  },
  { key: "amenities", label: "حداقل سه امکانات/ویژگی انتخاب‌شده", weight: 5, test: (p) => (p.amenityCount ?? 0) >= 3 || (p.amenitiesExtra ?? "").trim().length >= 10 },
  { key: "contact", label: "اطلاعات تماس مشخص", weight: 5, test: (p) => !!(p.contactName ?? "").trim() && !!(p.contactPhone ?? "").trim() },
  { key: "location", label: "موقعیت جغرافیایی (شهر/منطقه)", weight: 5, test: (p) => !!p.hasLocation },
];

export function computeListingScore(p: ScoreInput): ScoreResult {
  let score = 0;
  const missing: { key: string; label: string }[] = [];
  for (const c of CRITERIA) {
    if (c.test(p)) score += c.weight;
    else missing.push({ key: c.key, label: c.label });
  }
  return { score: Math.min(100, score), missing };
}
