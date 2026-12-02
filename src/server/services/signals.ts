import { db } from "@/lib/db";
import { forbidden } from "../http";
import { isAdmin } from "./properties";
import type { SafeUser } from "../session";

/**
 * Anti-fraud signals (Phase 1).
 *
 * Every signal here is a REVIEW HINT for the admin team — never an automatic
 * reason to delete or hide a listing. Each item carries its own numbers so the
 * reviewer can judge (median price, sample size, repetition count, …).
 */

export const SIGNAL_LABELS: Record<string, string> = {
  DUPLICATE_TITLE: "عنوان تکراری",
  REUSED_PHOTOS: "تصاویر تکراری بین آگهی‌های مختلف",
  SAME_CONTACT_PHONE: "یک شماره تماس برای چند آگهی‌دهنده",
  LOW_PRICE_AREA: "قیمت مشکوک‌شده پایین‌تر از محدوده منطقه",
  OPEN_REPORTS: "گزارش‌های تخلف باز متعدد",
};

type Signal = { type: string; label: string; detail: string; severity: "LOW" | "MEDIUM" | "HIGH" };

type CandidateRow = {
  id: string; code: string; title: string; status: string; type: string; transactionType: string;
  landArea: number | null; buildArea: number | null;
  salePrice: number | null; rahnAmount: number | null; rentAmount: number | null;
  contactPhone: string | null;
  cityId: string | null; regionId: string | null;
  hostId: string; hostName: string | null;
  imageUrls: string[];
  openReports: number;
};

function normalizeTitle(title: string): string {
  return title
    .replace(/[\u200c\u200f\u200e]/g, " ") // ZWNJ / marks
    .replace(/[«»"'.,،؛:!؟?()\-_/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function effectivePrice(p: CandidateRow): number | null {
  switch (p.transactionType) {
    case "SALE": return p.salePrice ?? null;
    case "RAHN": return p.rahnAmount ?? null;
    case "RAHN_RENT": return p.rahnAmount ?? p.rentAmount ?? null;
    default: return p.rentAmount ?? p.salePrice ?? null;
  }
}

function median(nums: number[]): number {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function areaOf(p: CandidateRow): number | null {
  return p.landArea && p.landArea > 0 ? p.landArea : p.buildArea && p.buildArea > 0 ? p.buildArea : null;
}

/** Scan published listings and return flagged items with explainable signals. */
export async function riskScan(
  user: Pick<SafeUser, "role">,
  opts?: { limit?: number }
): Promise<{ items: { property: Record<string, unknown>; signals: Signal[] }[]; scanned: number }> {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const limit = Math.min(opts?.limit ?? 60, 200);

  const rows = await db.property.findMany({
    where: { status: { in: ["PUBLISHED", "PENDING", "APPROVED"] } },
    orderBy: { publishedAt: "desc" },
    take: 1000,
    select: {
      id: true, code: true, title: true, status: true, type: true, transactionType: true,
      landArea: true, buildArea: true, salePrice: true, rahnAmount: true, rentAmount: true,
      contactPhone: true, cityId: true, regionId: true, hostId: true,
      host: { select: { fullName: true } },
      images: { select: { url: true }, take: 12 },
      _count: { select: { complaints: { where: { status: { not: "RESOLVED" } } } } },
    },
  });

  const candidates: CandidateRow[] = rows.map((r) => ({
    id: r.id, code: r.code, title: r.title, status: r.status, type: r.type, transactionType: r.transactionType,
    landArea: r.landArea, buildArea: r.buildArea,
    salePrice: r.salePrice, rahnAmount: r.rahnAmount, rentAmount: r.rentAmount,
    contactPhone: r.contactPhone, cityId: r.cityId, regionId: r.regionId, hostId: r.hostId,
    hostName: r.host?.fullName ?? null,
    imageUrls: r.images.map((i) => i.url),
    openReports: r._count.complaints,
  }));

  // ── Precompute groupings ──
  const titleGroups = new Map<string, CandidateRow[]>();
  for (const p of candidates) {
    const key = normalizeTitle(p.title);
    if (key.length < 8) continue;
    const arr = titleGroups.get(key) ?? [];
    arr.push(p);
    titleGroups.set(key, arr);
  }

  const photoOwners = new Map<string, Set<string>>();
  for (const p of candidates) {
    for (const url of p.imageUrls) {
      const set = photoOwners.get(url) ?? new Set<string>();
      set.add(p.hostId);
      photoOwners.set(url, set);
    }
  }
  const reusedPhotoHosts = new Set<string>();
  for (const [, owners] of photoOwners) {
    if (owners.size > 1) for (const h of owners) reusedPhotoHosts.add(h);
  }

  const phoneHosts = new Map<string, Set<string>>();
  for (const p of candidates) {
    const phone = (p.contactPhone ?? "").replace(/\D/g, "");
    if (phone.length < 10) continue;
    const set = phoneHosts.get(phone) ?? new Set<string>();
    set.add(p.hostId);
    phoneHosts.set(phone, set);
  }

  // price-per-م² medians per (type + transactionType) among published rows with both values
  const ppmGroups = new Map<string, number[]>();
  for (const p of candidates) {
    if (p.status !== "PUBLISHED") continue;
    const price = effectivePrice(p);
    const area = areaOf(p);
    if (!price || !area) continue;
    const key = `${p.type}|${p.transactionType}`;
    const arr = ppmGroups.get(key) ?? [];
    arr.push(Math.round(price / area));
    ppmGroups.set(key, arr);
  }

  const phoneOwnerCount = new Map<string, number>();
  for (const [, hosts] of phoneHosts) {
    for (const h of hosts) phoneOwnerCount.set(h, (phoneOwnerCount.get(h) ?? 0) + 1);
  }

  const items: { property: Record<string, unknown>; signals: Signal[] }[] = [];
  for (const p of candidates) {
    const signals: Signal[] = [];

    // 1) duplicate title (same normalized title by ANOTHER host is the strong case)
    const tKey = normalizeTitle(p.title);
    const tGroup = titleGroups.get(tKey);
    if (tGroup && tGroup.length > 1) {
      const others = tGroup.filter((x) => x.id !== p.id);
      const crossHost = others.some((x) => x.hostId !== p.hostId);
      signals.push({
        type: "DUPLICATE_TITLE",
        label: SIGNAL_LABELS.DUPLICATE_TITLE,
        detail: crossHost
          ? `عنوان یکسان با ${others.length} آگهی دیگر از کاربران مختلف`
          : `عنوان یکسان با ${others.length} آگهی دیگر از همین کاربر`,
        severity: crossHost ? "HIGH" : "MEDIUM",
      });
    }

    // 2) reused photos across different hosts
    if (p.imageUrls.some((url) => (photoOwners.get(url)?.size ?? 0) > 1)) {
      signals.push({
        type: "REUSED_PHOTOS",
        label: SIGNAL_LABELS.REUSED_PHOTOS,
        detail: "حداقل یکی از تصاویر این آگهی در آگهی کاربر دیگری هم استفاده شده",
        severity: "HIGH",
      });
    }

    // 3) same contact phone under multiple hosts
    const phoneKey = (p.contactPhone ?? "").replace(/\D/g, "");
    if (phoneKey.length >= 10 && (phoneHosts.get(phoneKey)?.size ?? 0) > 1) {
      const hosts = phoneHosts.get(phoneKey)!.size;
      signals.push({
        type: "SAME_CONTACT_PHONE",
        label: SIGNAL_LABELS.SAME_CONTACT_PHONE,
        detail: `این شماره تماس در آگهی‌های ${hosts} کاربر متفاوت دیده شده`,
        severity: "MEDIUM",
      });
    }

    // 4) suspiciously low price (explainable: vs median of same type+transaction)
    const price = effectivePrice(p);
    const area = areaOf(p);
    if (p.status === "PUBLISHED" && price && area) {
      const key = `${p.type}|${p.transactionType}`;
      const sample = ppmGroups.get(key) ?? [];
      if (sample.length >= 5) {
        const med = median(sample);
        const ppm = Math.round(price / area);
        if (med > 0 && ppm < med * 0.4) {
          signals.push({
            type: "LOW_PRICE_AREA",
            label: SIGNAL_LABELS.LOW_PRICE_AREA,
            detail: `قیمت هر متر ${ppm.toLocaleString("fa-IR")} در برابر میانه ${med.toLocaleString("fa-IR")} (نمونه ${sample.length} آگهی هم‌نوع)`,
            severity: "MEDIUM",
          });
        }
      }
    }

    // 5) several open reports
    if (p.openReports >= 2) {
      signals.push({
        type: "OPEN_REPORTS",
        label: SIGNAL_LABELS.OPEN_REPORTS,
        detail: `${p.openReports} گزارش تخلف باز در انتظار بررسی`,
        severity: p.openReports >= 4 ? "HIGH" : "MEDIUM",
      });
    }

    if (!signals.length) continue;
    items.push({
      property: {
        id: p.id, code: p.code, title: p.title, status: p.status,
        type: p.type, transactionType: p.transactionType,
        hostName: p.hostName, regionId: p.regionId, cityId: p.cityId,
        salePrice: p.salePrice, rahnAmount: p.rahnAmount, rentAmount: p.rentAmount,
        landArea: p.landArea, buildArea: p.buildArea,
      },
      signals: signals.sort((a, b) => (a.severity === "HIGH" ? -1 : 1) - (b.severity === "HIGH" ? -1 : 1)),
    });
  }

  items.sort((a, b) => b.signals.length - a.signals.length);
  return { items: items.slice(0, limit), scanned: candidates.length };
}
