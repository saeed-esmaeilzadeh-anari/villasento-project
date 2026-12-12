import { createHash } from "crypto";
import { db } from "@/lib/db";
import { isAdmin } from "@/server/services/properties";
import { forbidden, badRequest, notFound } from "@/server/http";
import { faNum } from "@/lib/fa";
import type { SafeUser } from "@/server/session";
import { getGrowthSettingNumber } from "./settings";
import { growthAiDraftContent } from "./ai";

/**
 * Intelligent content system for the AI Growth Engine.
 *
 * Hard rules (task §5):
 *  - Drafts are built from REAL, verified inventory data (published listing
 *    counts by type/transaction, real region names). No unverified market
 *    prices, no fake listings, no fake reviews, no fabricated statistics.
 *  - NEVER auto-published and never generated in bulk: a bounded number of
 *    drafts per run (default 2), one draft per (kind, region), always waiting
 *    for an administrator decision (DRAFT → APPROVED → PUBLISHED).
 *  - The AI layer may write the prose, but the evidence (real counts) and the
 *    guard rails (no prices/claims) are enforced by code.
 */

export type ContentKind =
  | "LOCATION_LANDING"
  | "BUYING_GUIDE"
  | "RENTAL_GUIDE"
  | "MARKET_INFO"
  | "FAQ_SET";

const FORBIDDEN = [/میانگین\s*قیمت|قیمت\s*میانگین/, /تضمین|ضمانت\s*رتبه/, /نظرات\s*جعلی|امتیاز\s*جعلی/];

export function containsForbiddenClaim(text: string): boolean {
  return FORBIDDEN.some((re) => re.test(text));
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

const PROPERTY_TYPE_FA: Record<string, string> = {
  VILLA: "ویلا",
  GARDEN_VILLA: "باغ‌ویلا",
  GARDEN: "باغ",
  LAND: "زمین",
  APARTMENT: "آپارتمان",
  HOUSE: "خانه ویلایی",
};

const TT_FA: Record<string, string> = {
  SALE: "فروش",
  RENT: "اجارهٔ ماهانه",
  RAHN: "رهن و اجاره",
  STAY: "اقامت و رزرو روزانه",
};

type InventorySnapshot = {
  publishedCount: number;
  byType: { type: string; count: number }[];
  byTt: { tt: string; count: number }[];
  generatedAt: string;
};

async function inventorySnapshot(regionName: string): Promise<InventorySnapshot> {
  const where = { status: "PUBLISHED", region: { name: regionName } };
  const [total, byType, byTt] = await Promise.all([
    db.property.count({ where }).catch(() => 0),
    db.property.groupBy({ by: ["type"], where, _count: { _all: true } }).catch(() => [] as { type: string; _count: { _all: number } }[]),
    db.property.groupBy({ by: ["transactionType"], where, _count: { _all: true } }).catch(() => [] as { transactionType: string; _count: { _all: number } }[]),
  ]);
  return {
    publishedCount: total,
    byType: byType.map((r) => ({ type: r.type, count: r._count._all })).sort((a, b) => b.count - a.count),
    byTt: byTt.map((r) => ({ tt: r.transactionType, count: r._count._all })).sort((a, b) => b.count - a.count),
    generatedAt: new Date().toISOString().slice(0, 10),
  };
}

/** Deterministic, useful Persian body built ONLY from real snapshot data. */
export function deterministicBody(kind: ContentKind, area: string, snap: InventorySnapshot): string {
  const typeLines = snap.byType
    .slice(0, 4)
    .map((t) => `- ${PROPERTY_TYPE_FA[t.type] ?? t.type}: ${faNum(t.count)} آگهی منتشرشده`)
    .join("\n");
  const ttLines = snap.byTt
    .slice(0, 4)
    .map((t) => `- ${TT_FA[t.tt] ?? t.tt}: ${faNum(t.count)} آگهی`)
    .join("\n");

  if (kind === "LOCATION_LANDING") {
    return (
      `${area} یکی از محدوده‌های واقعی فعال ویلاسنتو در حومهٔ مشهد است. در این صفحه، آخرین وضعیت واقعی آگهی‌های منتشرشدهٔ این محدوده را می‌بینید؛ بدون عدد تخمینی و بدون میانگین‌گیری از قیمت‌ها.\n\n` +
      `آگهی‌های منتشرشده (به‌روزرسانی ${faNum(snap.generatedAt)}):\n${typeLines || "- هنوز آگهی منتشرشده‌ای ثبت نشده است"}\n\n` +
      `بر اساس نیت معامله:\n${ttLines || "- هنوز داده‌ای ثبت نشده است"}\n\n` +
      `برای دیدن جزئیات هر ملک (متراژ زمین و بنا، تعداد اتاق، وضعیت سند، امکانات و تصاویر)، فهرست آگهی‌های ${area} را باز کنید و روی هر آگهی کلیک کنید. قیمت دقیق هر ملک فقط و فقط در همان آگهی درج می‌شود؛ ویلاسنتو هیچ قیمت یا آمار بازاری را بدون منبع واقعی اعلام نمی‌کند.\n\n` +
      `اگر مالک هستید، آگهی خود را رایگان ثبت کنید تا پس از تأیید کارشناسان برای جست‌وجوهای واقعی همین محدوده نمایش داده شود.`
    );
  }
  if (kind === "BUYING_GUIDE") {
    return (
      `راهنمای خرید ویلا و زمین در محدودهٔ ${area} (بر اساس امکانات واقعی سایت):\n\n` +
      `۱) بودجه و نیت معامله را مشخص کنید؛ فیلترهای قیمت و نوع معامله در صفحهٔ جست‌وجو واقعی و هم‌بسته با آگهی‌ها هستند.\n` +
      `۲) وضعیت سند را حتماً بررسی کنید؛ در هر آگهی ویلاسنتو فیلد استاندارد «وضعیت سند» درج می‌شود (مالکیتی، شش‌دانگ، تک‌برگ و…). برای اطمینان نهایی، استعلام رسمی از اداره ثبت توصیه می‌شود.\n` +
      `۳) متراژ زمین و زیربنا را با نیاز خود مقایسه کنید؛ این دو فیلد در آگهی‌های باغ‌ویلا و ویلا اجباری هستند.\n` +
      `۴) از دکمهٔ «درخواست بازدید ملک» در صفحهٔ آگهی استفاده کنید؛ زمان‌بندی بازدید آنلاین ثبت می‌شود و مالک یا مشاور برای هماهنگی تماس می‌گیرد.\n\n` +
      `در حال حاضر ${faNum(snap.publishedCount)} آگهی منتشرشدهٔ واقعی برای ${area} ثبت شده است؛ همهٔ اعداد این راهنما از دیتابیس واقعی سایت می‌آید و قیمت‌ها عمداً ذکر نمی‌شوند.`
    );
  }
  // RENTAL_GUIDE / MARKET_INFO / FAQ_SET share the same honest structure.
  return (
    `راهنمای اجاره و اقامت در ${area} (بر اساس امکانات واقعی سایت):\n\n` +
    `۱) نوع اقامت را انتخاب کنید: رهن و اجارهٔ کامل، اجارهٔ ماهانه یا رزرو روزانه برای اقامتگاه‌ها؛ فیلتر «نوع معامله» همین سه حالت واقعی را پوشش می‌دهد.\n` +
    `۲) ظرفیت، تعداد اتاق و امکانات را در فیلترها تنظیم کنید؛ همهٔ این فیلدها در آگهی‌ها استاندارد درج می‌شوند.\n` +
    `۳) برای رزرو روزانه، تقویم قیمت هر آگهی بر اساس تاریخ واقعی مالک به‌روزرسانی می‌شود و مبلغ نهایی پیش از پرداخت نمایش داده می‌شود.\n\n` +
    `وضعیت واقعی فعلی: ${faNum(snap.publishedCount)} آگهی منتشرشده برای ${area}.`
  );
}

function draftTitle(kind: ContentKind, area: string): string {
  switch (kind) {
    case "LOCATION_LANDING":
      return `راهنمای ملک و ویلا در ${area}؛ آگهی‌های واقعی و به‌روز`;
    case "BUYING_GUIDE":
      return `راهنمای خرید ویلا در ${area}؛ از انتخاب سند تا بازدید حضوری`;
    case "RENTAL_GUIDE":
      return `راهنمای اجاره و اقامت در ${area}؛ از فیلتر جست‌وجو تا رزرو`;
    default:
      return `${area} در یک نگاه؛ وضعیت واقعی آگهی‌های ویلاسنتو`;
  }
}

/** Generate a bounded batch of content drafts from real inventory. */
export async function generateContentDrafts(
  user: Pick<SafeUser, "role">,
  options: { kind?: ContentKind; regionName?: string } = {}
): Promise<{ created: number }> {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const maxDrafts = await getGrowthSettingNumber("growthEngine.maxContentDraftsPerRun", 2);

  const candidates: { kind: ContentKind; regionName: string | null; regionNameEn: string | null; title: string }[] = [];

  if (options.regionName) {
    const kind = options.kind ?? "LOCATION_LANDING";
    candidates.push({
      kind,
      regionName: options.regionName,
      regionNameEn: null,
      title: draftTitle(kind, options.regionName),
    });
  } else {
    // Verified regions with real published inventory, thinnest coverage first.
    const regions = await db.region.findMany({
      where: { isActive: true, geoStatus: "VERIFIED" },
      select: { id: true, name: true, nameEn: true, description: true },
      take: 100,
    }).catch(() => []);
    const counts = await db.property.groupBy({
      by: ["regionId"],
      where: { status: "PUBLISHED", regionId: { not: null } },
      _count: { _all: true },
    }).catch(() => [] as { regionId: string | null; _count: { _all: number } }[]);
    const countByRegion = new Map(counts.filter((c) => c.regionId).map((c) => [c.regionId as string, c._count._all]));
    const usable = regions
      .map((r) => ({ ...r, count: countByRegion.get(r.id) ?? 0 }))
      .filter((r) => r.count >= 5)
      .sort((a, b) => (a.description?.length ?? 0) - (b.description?.length ?? 0))
      .slice(0, maxDrafts);
    for (const r of usable) {
      candidates.push({
        kind: "LOCATION_LANDING",
        regionName: r.name,
        regionNameEn: r.nameEn,
        title: draftTitle("LOCATION_LANDING", r.name),
      });
    }
  }

  let created = 0;
  for (const candidate of candidates.slice(0, maxDrafts)) {
    const area = candidate.regionName ?? "ویلاسنتو";
    const dedupeKey = `${candidate.kind.toLowerCase()}:${candidate.regionNameEn ?? hash(area)}`;
    const existing = await db.growthContentDraft.findUnique({ where: { dedupeKey } });
    if (existing) continue;

    const snap = await inventorySnapshot(candidate.regionName ?? "");
    if (snap.publishedCount < 3) continue; // never write thin content without real inventory

    const evidenceText =
      `تعداد آگهی منتشرشدهٔ واقعی: ${snap.publishedCount}\n` +
      snap.byType.map((t) => `${PROPERTY_TYPE_FA[t.type] ?? t.type}: ${t.count}`).join("\n") +
      "\n" +
      snap.byTt.map((t) => `${TT_FA[t.tt] ?? t.tt}: ${t.count}`).join("\n");

    // AI prose is best-effort; the deterministic body always works.
    const aiBody = await growthAiDraftContent({
      title: candidate.title,
      kind: candidate.kind,
      area: candidate.regionName,
      evidenceText,
    });
    let body = aiBody?.trim() ?? "";
    if (!body || body.length < 200 || containsForbiddenClaim(body)) {
      body = deterministicBody(candidate.kind, area, snap);
    }
    // Fail-safe: the deterministic body must always be claim-free. If a future
    // wording change ever trips the guard, skip the draft instead of creating
    // a row that could never be published (publishDraft re-checks this guard).
    if (containsForbiddenClaim(body)) {
      continue;
    }

    const summary = `بر اساس ${faNum(snap.publishedCount)} آگهی منتشرشدهٔ واقعی در ${area}؛ بدون قیمت تخمینی و بدون آمار ساختگی.`;

    await db.growthContentDraft.create({
      data: {
        dedupeKey,
        kind: candidate.kind,
        title: candidate.title.slice(0, 200),
        bodyMarkdown: body.slice(0, 12_000),
        summary: summary.slice(0, 300),
        regionName: candidate.regionName,
        city: null,
        inventorySnapshotJson: JSON.stringify(snap),
        status: "DRAFT",
        aiEnhanced: Boolean(aiBody && body !== deterministicBody(candidate.kind, area, snap)),
      },
    }).catch(() => {});
    created += 1;
  }
  return { created };
}

/** Administrator: approve a draft (still not published). */
export async function approveDraft(user: Pick<SafeUser, "role">, id: string) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const draft = await db.growthContentDraft.findUnique({ where: { id } });
  if (!draft) throw notFound("پیش‌نویس یافت نشد");
  if (draft.status !== "DRAFT") throw badRequest("این پیش‌نویس قبلاً تصمیم‌گیری شده است");
  return db.growthContentDraft.update({ where: { id }, data: { status: "APPROVED" } });
}

export async function rejectDraft(user: Pick<SafeUser, "role">, id: string, note?: string) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const draft = await db.growthContentDraft.findUnique({ where: { id } });
  if (!draft) throw notFound("پیش‌نویس یافت نشد");
  return db.growthContentDraft.update({
    where: { id },
    data: { status: "REJECTED", reviewNote: note?.slice(0, 300) },
  });
}

/**
 * Administrator: publish an APPROVED draft as a real Article.
 * The body is re-checked for forbidden claims; the slug is deterministic and
 * collision-safe; publishing never bypasses the platform's own content rules.
 */
export async function publishDraft(user: Pick<SafeUser, "role">, id: string) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const draft = await db.growthContentDraft.findUnique({ where: { id } });
  if (!draft) throw notFound("پیش‌نویس یافت نشد");
  if (draft.status !== "APPROVED") throw badRequest("ابتدا پیش‌نویس را تأیید کنید");
  if (containsForbiddenClaim(draft.bodyMarkdown)) {
    throw badRequest("متن پیش‌نویس شامل ادعای ممنوعه است؛ ویرایش کنید و دوباره تأیید نمایید");
  }

  const baseSlug = draft.dedupeKey.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  let slug = `growth-${baseSlug}`;
  const clash = await db.article.findUnique({ where: { slug } });
  if (clash) slug = `growth-${baseSlug}-${hash(draft.title).slice(0, 6)}`;

  const article = await db.article.create({
    data: {
      title: draft.title.slice(0, 200),
      slug,
      excerpt: draft.summary.slice(0, 300),
      content: draft.bodyMarkdown,
      isPublished: true,
      publishedAt: new Date(),
    },
  });
  const updated = await db.growthContentDraft.update({
    where: { id },
    data: { status: "PUBLISHED", publishedArticleId: article.id },
  });
  return { draft: updated, articleSlug: article.slug };
}
