import { db } from "@/lib/db";
import { faNum, money } from "@/lib/fa";
import { PROPERTY_TYPE_LABELS, TRANSACTION_TYPE_LABELS } from "@/lib/fa";
import { notFound } from "./guard";

/**
 * Explainable price analysis (تحلیل قیمت قابل‌توضیح) — v1, fully honest:
 * every number comes from real PUBLISHED listings in the same transaction
 * type + property type + city; when the sample is too small the service
 * explicitly says so and never invents a verdict or a fake number.
 */

const COMPARE_WINDOW_DAYS = 150;
/** Below this sample size we refuse to judge (honesty rule from the spec). */
export const MIN_SAMPLE = 5;
const SIZE_TOLERANCE = 0.6; // ±60% size band for comparables

type PriceBasis = { id: string; amount: number; sizeM: number; ppm: number; code: string; title: string; url: string; publishedAt: Date | null; sizeLabel: string };

function basisFor(p: {
  transactionType: string; salePrice: number | null; rahnAmount: number | null; rentAmount: number | null;
  buildArea: number | null; landArea: number | null; code: string; slug: string | null; id: string; title: string; publishedAt: Date | null;
}): { amount: number; sizeM: number; sizeLabel: string } | null {
  const sizeM = p.transactionType === "SALE" ? (p.buildArea ?? p.landArea) : (p.buildArea ?? p.landArea);
  if (!sizeM || sizeM < 20) return null;
  const amount = p.transactionType === "SALE"
    ? p.salePrice
    : p.transactionType === "RAHN"
      ? p.rahnAmount
      : p.rentAmount;
  if (amount == null || amount <= 0) return null;
  return {
    amount, sizeM,
    sizeLabel: (p.buildArea ? "بنا" : "زمین") + " " + faNum(sizeM) + " متر",
  };
}

function ppmOf(b: { amount: number; sizeM: number }): number {
  return Math.round(b.amount / b.sizeM);
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function quartiles(values: number[]): { p25: number; p75: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const q = (pos: number) => sorted[Math.min(n - 1, Math.max(0, Math.floor(pos * (n - 1))))];
  return { p25: q(0.25), p75: q(0.75) };
}

export type PriceInsightT = {
  ok: boolean;
  reason?: string;
  sampleSize: number;
  scope: "REGION" | "CITY";
  scopeLabel: string;
  kindLabel: string;
  ttLabel: string;
  medianPpm: number | null;
  p25Ppm: number | null;
  p75Ppm: number | null;
  thisPpm: number | null;
  position: string | null;
  windowDays: number;
  comparables: { code: string; title: string; url: string; priceLabel: string; ppmLabel: string; sizeLabel: string }[];
  factors: { label: string; value: string; weight: "high" | "medium" | "info" }[];
};

function priceLabel(tt: string, amount: number): string {
  if (tt === "SALE") return money(amount) + " تومان";
  if (tt === "RAHN") return "رهن " + money(amount);
  return money(amount) + " تومان/شب";
}

function ppmLabel(tt: string, ppm: number): string {
  if (tt === "SALE") return money(ppm) + " تومان بر متر";
  if (tt === "RAHN") return money(ppm) + " تومان رهن بر متر";
  return money(ppm) + " تومان شبانه بر متر";
}

async function collectComparables(opts: {
  transactionType: string; type: string; cityId?: string | null; regionId?: string | null;
  sizeM: number | null; excludeId?: string;
}): Promise<PriceBasis[]> {
  const since = new Date(Date.now() - COMPARE_WINDOW_DAYS * 24 * 3600 * 1000);
  const where: Record<string, unknown> = {
    status: "PUBLISHED",
    transactionType: opts.transactionType,
    type: opts.type,
    createdAt: { gte: since },
  };
  if (opts.cityId) where.cityId = opts.cityId;
  const rows = await db.property.findMany({
    where,
    select: {
      id: true, code: true, slug: true, title: true, transactionType: true,
      salePrice: true, rahnAmount: true, rentAmount: true,
      buildArea: true, landArea: true, regionId: true, publishedAt: true, createdAt: true,
    },
    take: 400,
    orderBy: { createdAt: "desc" },
  });
  const out: PriceBasis[] = [];
  for (const r of rows) {
    if (opts.excludeId && r.id === opts.excludeId) continue;
    const sizeM = r.buildArea ?? r.landArea;
    if (opts.sizeM && sizeM && (sizeM < opts.sizeM * (1 - SIZE_TOLERANCE) || sizeM > opts.sizeM * (1 + SIZE_TOLERANCE))) continue;
    const b = basisFor(r);
    if (!b) continue;
    out.push({
      id: r.id,
      amount: b.amount, sizeM: b.sizeM, ppm: ppmOf(b),
      code: r.code, title: r.title,
      url: (r.transactionType === "STAY" ? "/stay/" : "/property/") + encodeURIComponent(r.slug ?? r.id),
      publishedAt: r.publishedAt ?? r.createdAt,
      sizeLabel: b.sizeLabel,
    });
  }
  return out;
}

/**
 * Public entry: insight for one listing (id) — or for a hypothetical filter
 * set (used by the listing form before publishing). When `sizeM` is null the
 * per-meter analysis is skipped and only the raw price distribution is shown.
 */
export async function priceInsight(opts: {
  transactionType: string; type: string; cityId?: string | null; cityLabel?: string | null;
  regionId?: string | null; regionLabel?: string | null;
  sizeM?: number | null; thisAmount?: number | null; thisCode?: string; thisId?: string;
}): Promise<PriceInsightT> {
  const tt = opts.transactionType;
  const ttLabel = TRANSACTION_TYPE_LABELS[tt] ?? tt;
  const kindLabel = PROPERTY_TYPE_LABELS[opts.type] ?? opts.type;

  const comps = await collectComparables({
    transactionType: tt,
    type: opts.type,
    cityId: opts.cityId ?? null,
    sizeM: opts.sizeM ?? null,
    excludeId: opts.thisId,
  });

  // Prefer same-region subset when it alone is a valid sample
  let scoped = comps;
  let scope: "REGION" | "CITY" = "CITY";
  if (opts.regionId) {
    const regionRows = await db.property.findMany({
      where: { status: "PUBLISHED", transactionType: tt, type: opts.type, regionId: opts.regionId, createdAt: { gte: new Date(Date.now() - COMPARE_WINDOW_DAYS * 24 * 3600 * 1000) } },
      select: { id: true, code: true },
      take: 400,
    });
    const regionIds = new Set(regionRows.map((r) => r.id));
    const regionComps = comps.filter((c) => regionIds.has(c.id));
    if (regionComps.length >= MIN_SAMPLE) {
      scoped = regionComps;
      scope = "REGION";
    }
  }

  const ppms = scoped.map((c) => c.ppm);
  const sampleSize = ppms.length;
  const scopeLabel = scope === "REGION"
    ? `محله/منطقهٔ ${opts.regionLabel ?? "انتخابی"}`
    : (opts.cityLabel ?? "شهر");

  const base: PriceInsightT = {
    ok: false,
    sampleSize,
    scope,
    scopeLabel,
    kindLabel,
    ttLabel,
    medianPpm: null, p25Ppm: null, p75Ppm: null,
    thisPpm: null, position: null,
    windowDays: COMPARE_WINDOW_DAYS,
    comparables: [],
    factors: [],
  };

  if (sampleSize < MIN_SAMPLE) {
    base.reason = `تا امروز فقط ${faNum(sampleSize)} آگهی هم‌خوان (${kindLabel} ${ttLabel} در ${scopeLabel} در ${faNum(COMPARE_WINDOW_DAYS)} روز اخیر) منتشر شده است؛ برای قضاوت منصفانه به حداقل ${faNum(MIN_SAMPLE)} نمونه نیاز است. ویلاسنتو عمداً عدد جعلی نمایش نمی‌دهد.`;
    base.comparables = scoped.slice(0, 5).map((c) => ({
      code: c.code, title: c.title, url: c.url,
      priceLabel: priceLabel(tt, c.amount), ppmLabel: ppmLabel(tt, c.ppm), sizeLabel: c.sizeLabel,
    }));
    return base;
  }

  const { p25, p75 } = quartiles(ppms);
  const medianPpm = median(ppms);
  base.ok = true;
  base.medianPpm = medianPpm;
  base.p25Ppm = p25;
  base.p75Ppm = p75;
  base.comparables = scoped
    .slice()
    .sort((a, b) => Math.abs(a.ppm - medianPpm) - Math.abs(b.ppm - medianPpm))
    .slice(0, 5)
    .map((c) => ({
      code: c.code, title: c.title, url: c.url,
      priceLabel: priceLabel(tt, c.amount), ppmLabel: ppmLabel(tt, c.ppm), sizeLabel: c.sizeLabel,
    }));

  const factors: PriceInsightT["factors"] = [
    { label: "دادهٔ مبنای مقایسه", value: `${faNum(sampleSize)} آگهی منتشرشدهٔ هم‌خوان در ${scopeLabel} در ${faNum(COMPARE_WINDOW_DAYS)} روز اخیر`, weight: "high" },
    { label: "میانهٔ قیمت هر متر", value: ppmLabel(tt, medianPpm), weight: "high" },
    { label: "دامنهٔ معمول (۲۵٪ تا ۷۵٪)", value: `${ppmLabel(tt, p25)} تا ${ppmLabel(tt, p75)}`, weight: "medium" },
  ];

  if (opts.thisAmount != null && opts.sizeM) {
    const thisPpm = Math.round(opts.thisAmount / opts.sizeM);
    base.thisPpm = thisPpm;
    let position: string;
    if (thisPpm > p75) position = "بالاتر از دامنهٔ معمول نمونه‌ها";
    else if (thisPpm < p25) position = "پایین‌تر از دامنهٔ معمول نمونه‌ها";
    else position = "داخل دامنهٔ معمول نمونه‌ها";
    base.position = position;
    factors.push({
      label: "جایگاه این آگهی",
      value: `${position} — ${ppmLabel(tt, thisPpm)} در برابر میانهٔ ${money(medianPpm)}`,
      weight: "high",
    });
    const diffPct = medianPpm > 0 ? Math.round(((thisPpm - medianPpm) / medianPpm) * 100) : 0;
    factors.push({
      label: "اختلاف با میانه",
      value: `${diffPct >= 0 ? "+" : "−"}${faNum(Math.abs(diffPct))}٪`,
      weight: "medium",
    });
  }

  base.factors = factors;
  return base;
}

/** Insight for an existing listing row (used by the property page). */
export async function priceInsightForListing(id: string): Promise<PriceInsightT> {
  const p = await db.property.findUnique({
    where: { id },
    select: {
      id: true, code: true, slug: true, title: true, type: true, transactionType: true, status: true,
      salePrice: true, rahnAmount: true, rentAmount: true, publishedAt: true,
      buildArea: true, landArea: true,
      city: { select: { id: true, name: true } },
      region: { select: { id: true, name: true } },
    },
  });
  if (!p) throw notFound("ملک یافت نشد");
  if (p.status !== "PUBLISHED") throw notFound("تحلیل قیمت فقط برای آگهی منتشرشده ارائه می‌شود");
  const basis = basisFor(p);
  const amount = p.transactionType === "SALE" ? p.salePrice : p.transactionType === "RAHN" ? p.rahnAmount : p.rentAmount;
  return priceInsight({
    transactionType: p.transactionType,
    type: p.type,
    cityId: p.city?.id ?? null,
    cityLabel: p.city?.name ?? null,
    regionId: p.region?.id ?? null,
    regionLabel: p.region?.name ?? null,
    sizeM: basis?.sizeM ?? null,
    thisAmount: amount,
    thisCode: p.code,
    thisId: p.id,
  });
}
