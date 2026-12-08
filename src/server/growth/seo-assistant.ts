import { createHash } from "crypto";
import { db } from "@/lib/db";
import { isAdmin } from "@/server/services/properties";
import { forbidden, badRequest, notFound } from "@/server/http";
import type { SafeUser } from "@/server/session";
import { growthAiExplainSuggestion } from "./ai";

/**
 * AI SEO assistant — suggestion engine for the AI Growth Engine.
 *
 * Hard rules (task §4 + house rules inherited from the assistant/autopilot):
 *  - Every suggestion is DETERMINISTIC and evidence-based first; the shared
 *    AI provider may only add a Persian rationale. Nothing is applied
 *    automatically: every suggestion waits for an explicit administrator
 *    decision (status PENDING → APPLIED/REJECTED).
 *  - Applies are guarded writes: the original value is stored on the row,
 *    the write is verified by re-reading, and a failed verification marks
 *    the suggestion FAILED instead of silently lying.
 *  - Prices, area figures, ownership/legal claims and fake reviews are never
 *    generated (the forbidden-category guard below).
 *  - Bounded per run so a click can never trigger a bulk rewrite.
 */

const MAX_SUGGESTIONS_PER_RUN = 12;
const AI_RATIONALES_PER_RUN = 4;

export type SuggestionKind =
  | "META_TITLE"
  | "META_DESC"
  | "ALT_TEXT"
  | "FAQ"
  | "CONTENT_IDEA"
  | "INTERNAL_LINK";

const FORBIDDEN_PATTERNS: RegExp[] = [
  /قیمت\s*میانگین|میانگین\s*قیمت/,
  /تضمین|ضمانت\s*(رتبه|صد\s*درصد|اول)/,
  /سند\s*به\s*نام|تملیک/,
  /نظرات\s*کاربران\s*ما\s*میگوید|امتیاز\s*(۴|4|5)\s*ستاره/,
];

/** Guard: a generated value must never contain forbidden claims. */
export function containsForbiddenClaim(text: string): boolean {
  return FORBIDDEN_PATTERNS.some((re) => re.test(text));
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 20);
}

function dedupeKey(kind: string, targetType: string, targetId: string, proposedValue: string): string {
  return `${kind}:${targetType}:${targetId}:${hash(proposedValue)}`;
}

function cleanExcerpt(content: string, maxLength = 155): string {
  const plain = (content ?? "")
    .replace(/[#*`>[\]()!]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxLength) return plain;
  const cut = plain.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 60 ? cut.slice(0, lastSpace) : cut).trim() + "…";
}

function safeAiText(text: string | null): string | null {
  if (!text) return null;
  const clean = text.trim();
  if (!clean || clean.length > 700) return null;
  if (containsForbiddenClaim(clean)) return null;
  return clean;
}

type DraftSuggestion = {
  kind: SuggestionKind;
  targetType: string;
  targetId: string | null;
  targetUrl: string | null;
  targetLabel: string;
  proposedValue: string;
  originalValue: string;
  rationale: string;
  aiInput?: {
    kind: string;
    targetLabel: string;
    evidenceText: string;
    proposedValue: string;
  };
};

/** Generate a bounded batch of SEO suggestions from real content. */
export async function generateSeoSuggestions(
  user: Pick<SafeUser, "role">
): Promise<{ created: number; scanned: number }> {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");

  const drafts: DraftSuggestion[] = [];

  // 1) Published articles with weak meta descriptions.
  const articles = await db.article.findMany({
    where: { isPublished: true },
    select: { id: true, title: true, slug: true, excerpt: true, content: true },
    take: 100,
    orderBy: { updatedAt: "desc" },
  }).catch(() => []);
  const titleCounts = new Map<string, number>();
  for (const a of articles) {
    const key = a.title.trim().toLowerCase();
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
  }
  for (const article of articles) {
    if (drafts.length >= MAX_SUGGESTIONS_PER_RUN) break;
    const excerptLength = (article.excerpt ?? "").trim().length;
    if (excerptLength >= 60) continue;
    const proposed = cleanExcerpt(article.content);
    if (proposed.length < 40) continue;
    if (containsForbiddenClaim(proposed)) continue;
    drafts.push({
      kind: "META_DESC",
      targetType: "ARTICLE",
      targetId: article.id,
      targetUrl: `/article/${article.slug}`,
      targetLabel: article.title,
      proposedValue: proposed,
      originalValue: (article.excerpt ?? "").slice(0, 500),
      rationale: `توضیح متای مقالهٔ «${article.title}» کوتاه یا خالی است (${excerptLength} کاراکتر)؛ این پیشنهاد مستقیماً از متن واقعی همان مقاله ساخته شده است.`,
    });
  }

  // 2) Duplicate article titles (real duplicates, read-only CONTENT_IDEA).
  if (drafts.length < MAX_SUGGESTIONS_PER_RUN) {
    for (const [title, count] of titleCounts) {
      if (drafts.length >= MAX_SUGGESTIONS_PER_RUN) break;
      if (count < 2) continue;
      drafts.push({
        kind: "CONTENT_IDEA",
        targetType: "ARTICLE",
        targetId: null,
        targetUrl: null,
        targetLabel: title,
        proposedValue: `عنوان «${title}» روی ${count.toLocaleString("fa-IR")} مقاله تکراری است؛ برای هر مقاله یک عنوان متمایز و اختصاصی بنویسید تا محتوای تکراری در گوگل شناخته نشود.`,
        originalValue: "",
        rationale: "تشخیص محتوای تکراری: مقادیر واقعی از جدول مقاله‌ها مقایسه شده‌اند.",
      });
    }
  }

  // 3) Article bodies without any real landing link → internal link proposal.
  if (drafts.length < MAX_SUGGESTIONS_PER_RUN) {
    const linkable = await db.article.findMany({
      where: { isPublished: true, content: { not: { contains: "/l/" } } },
      select: { id: true, title: true, slug: true, content: true },
      take: 40,
      orderBy: { updatedAt: "desc" },
    }).catch(() => []);
    for (const article of linkable.slice(0, 4)) {
      if (drafts.length >= MAX_SUGGESTIONS_PER_RUN) break;
      const proposed =
        "\n\nهمچنین ببینید: [خرید ویلا در مشهد](/l/buy-villa-mashhad) و [رهن و اجاره ویلا](/l/rent-villa)";
      drafts.push({
        kind: "INTERNAL_LINK",
        targetType: "ARTICLE",
        targetId: article.id,
        targetUrl: `/article/${article.slug}`,
        targetLabel: article.title,
        proposedValue: proposed,
        originalValue: "",
        rationale: `متن مقالهٔ «${article.title}» هیچ پیوند داخلی به صفحات فرودی واقعی سایت ندارد؛ افزودن یک پیوند مرتبط، خزش و ناوبری داخلی را تقویت می‌کند.`,
      });
    }
  }

  // 4) Listing images without alt text (descriptive, from real listing data).
  if (drafts.length < MAX_SUGGESTIONS_PER_RUN) {
    const images = await db.propertyImage.findMany({
      where: { alt: "", property: { status: "PUBLISHED" } },
      select: {
        id: true,
        url: true,
        sort: true,
        property: { select: { id: true, slug: true, title: true, type: true, bedrooms: true, city: true, region: { select: { name: true } } } },
      },
      take: 20,
      orderBy: { propertyId: "asc" },
    }).catch(() => []);
    const seenProperty = new Set<string>();
    for (const img of images) {
      if (drafts.length >= MAX_SUGGESTIONS_PER_RUN) break;
      if (seenProperty.has(img.property.id)) continue; // one image per listing
      seenProperty.add(img.property.id);
      const p = img.property;
      const area = p.region?.name ?? p.city ?? "";
      const alt = `${p.title}${area ? " در " + area : ""} — تصویر ${Math.round(img.sort) + 1}`;
      if (containsForbiddenClaim(alt)) continue;
      drafts.push({
        kind: "ALT_TEXT",
        targetType: "IMAGE",
        targetId: img.id,
        targetUrl: p.slug ? `/property/${p.slug}` : null,
        targetLabel: p.title,
        proposedValue: alt,
        originalValue: "",
        rationale: `این تصویر از آگهی منتشرشدهٔ «${p.title}» متن جایگزین ندارد؛ پیشنهاد فقط از مشخصات واقعی همان آگهی ساخته شده است.`,
      });
    }
  }

  // 5) Site FAQ entries for verified regions with thin descriptions.
  if (drafts.length < MAX_SUGGESTIONS_PER_RUN) {
    const regions = await db.region.findMany({
      where: { isActive: true, geoStatus: "VERIFIED" },
      select: { id: true, name: true, nameEn: true, description: true },
      take: 60,
    }).catch(() => []);
    const publishedByRegion = await db.property.groupBy({
      by: ["regionId"],
      where: { status: "PUBLISHED", regionId: { not: null } },
      _count: { _all: true },
    }).catch(() => [] as { regionId: string | null; _count: { _all: number } }[]);
    const countByRegion = new Map(
      publishedByRegion.filter((r) => r.regionId).map((r) => [r.regionId as string, r._count._all])
    );
    for (const region of regions) {
      if (drafts.length >= MAX_SUGGESTIONS_PER_RUN) break;
      const count = countByRegion.get(region.id) ?? 0;
      if (count < 3) continue;
      const proposed = JSON.stringify({
        question: `چطور در ${region.name} ملک مورد نظر را پیدا کنم؟`,
        answer:
          `در ویلاسنتو آگهی‌های واقعی و منتشرشدهٔ ${region.name} در صفحهٔ همان منطقه فهرست می‌شود؛ می‌توانید بر اساس نوع ملک، نیت معامله و قیمت فیلتر کنید و برای دیدن جزئیات و تماس مستقیم، صفحهٔ هر آگهی را باز کنید. قیمت‌ها و مشخصات دقیق هر ملک فقط در آگهی همان ملک درج می‌شود.`,
      });
      drafts.push({
        kind: "FAQ",
        targetType: "REGION",
        targetId: region.id,
        targetUrl: `/region/${region.nameEn}`,
        targetLabel: region.name,
        proposedValue: proposed,
        originalValue: "",
        rationale: `منطقهٔ تأییدشدهٔ «${region.name}» ${count.toLocaleString("fa-IR")} آگهی منتشرشدهٔ واقعی دارد؛ یک پرسش متداول مفید بر اساس همین داده واقعی پیشنهاد می‌شود.`,
      });
    }
  }

  // Persist with dedupe (existing rows are never duplicated or overwritten).
  let created = 0;
  let aiDone = 0;
  for (const draft of drafts) {
    const key =
      draft.kind === "FAQ" && draft.targetType === "REGION" && draft.targetId
        ? `FAQ:REGION:${draft.targetId}:${hash(draft.proposedValue)}`
        : dedupeKey(draft.kind, draft.targetType, draft.targetId ?? "-", draft.proposedValue);
    const existing = await db.growthAiSuggestion.findUnique({ where: { dedupeKey: key } });
    if (existing) continue;

    // Bounded AI rationale for a few drafts (provider may be unavailable).
    let aiEnhanced = false;
    let aiRationale: string | null = null;
    if (draft.kind !== "CONTENT_IDEA" && aiDone < AI_RATIONALES_PER_RUN) {
      aiDone += 1;
      const explanation = await growthAiExplainSuggestion({
        kind: draft.kind,
        targetLabel: draft.targetLabel,
        evidenceText: draft.rationale,
        proposedValue: draft.proposedValue,
      });
      const clean = safeAiText(explanation);
      if (clean) {
        aiRationale = clean;
        aiEnhanced = true;
      }
    }

    await db.growthAiSuggestion.create({
      data: {
        dedupeKey: key,
        kind: draft.kind,
        targetType: draft.targetType,
        targetId: draft.targetId,
        targetUrl: draft.targetUrl,
        targetLabel: draft.targetLabel.slice(0, 200),
        proposedValue: draft.proposedValue.slice(0, 2000),
        originalValue: draft.originalValue.slice(0, 2000),
        rationale: aiRationale
          ? `${draft.rationale} توضیح هوش مصنوعی: ${aiRationale}`
          : draft.rationale,
        aiEnhanced,
        status: draft.kind === "CONTENT_IDEA" ? "PENDING" : "PENDING",
      },
    }).catch(() => {});
    created += 1;
  }

  return { created, scanned: drafts.length };
}

// ── Apply / reject (administrator decisions only) ────────────────────────────

async function applyArticleMeta(s: { targetId: string | null; proposedValue: string; originalValue: string }) {
  if (!s.targetId) throw badRequest("شناسهٔ مقاله نامعتبر است");
  const article = await db.article.findUnique({ where: { id: s.targetId } });
  if (!article) throw notFound("مقالهٔ هدف یافت نشد");
  await db.article.update({ where: { id: article.id }, data: { excerpt: s.proposedValue } });
  const after = await db.article.findUnique({ where: { id: article.id }, select: { excerpt: true } });
  if (after?.excerpt !== s.proposedValue) throw new Error("اعمال پیشنهاد تأیید نشد");
  return { field: "excerpt", before: s.originalValue };
}

async function applyImageAlt(s: { targetId: string | null; proposedValue: string; originalValue: string }) {
  if (!s.targetId) throw badRequest("شناسهٔ تصویر نامعتبر است");
  const image = await db.propertyImage.findUnique({ where: { id: s.targetId } });
  if (!image) throw notFound("تصویر هدف یافت نشد");
  await db.propertyImage.update({ where: { id: image.id }, data: { alt: s.proposedValue } });
  const after = await db.propertyImage.findUnique({ where: { id: image.id }, select: { alt: true } });
  if (after?.alt !== s.proposedValue) throw new Error("اعمال پیشنهاد تأیید نشد");
  return { field: "alt", before: s.originalValue };
}

async function applyFaq(s: { proposedValue: string; targetLabel: string }) {
  let parsed: { question?: string; answer?: string };
  try {
    parsed = JSON.parse(s.proposedValue) as { question?: string; answer?: string };
  } catch {
    throw badRequest("قالب پیشنهاد FAQ معتبر نیست");
  }
  if (!parsed.question || !parsed.answer) throw badRequest("پرسش و پاسخ هر دو الزامی است");
  if (containsForbiddenClaim(parsed.question + " " + parsed.answer)) {
    throw badRequest("این پیشنهاد شامل ادعای ممنوعه است و اعمال نمی‌شود");
  }
  const created = await db.faq.create({
    data: { question: parsed.question.slice(0, 300), answer: parsed.answer.slice(0, 1500), category: "GENERAL", isActive: true },
  });
  return { createdFaqId: created.id, question: parsed.question };
}

async function applyInternalLink(s: { targetId: string | null; proposedValue: string }) {
  if (!s.targetId) throw badRequest("شناسهٔ مقاله نامعتبر است");
  const article = await db.article.findUnique({ where: { id: s.targetId } });
  if (!article) throw notFound("مقالهٔ هدف یافت نشد");
  if (article.content.includes("/l/buy-villa-mashhad")) {
    throw badRequest("این پیوند داخلی قبلاً در مقاله وجود دارد");
  }
  await db.article.update({
    where: { id: article.id },
    data: { content: article.content + s.proposedValue },
  });
  const after = await db.article.findUnique({ where: { id: article.id }, select: { content: true } });
  if (!after?.content.includes("/l/buy-villa-mashhad")) throw new Error("اعمال پیشنهاد تأیید نشد");
  return { appended: s.proposedValue.length };
}

/** Apply an approved suggestion (administrator action). */
export async function applySuggestion(user: Pick<SafeUser, "role">, id: string) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const suggestion = await db.growthAiSuggestion.findUnique({ where: { id } });
  if (!suggestion) throw notFound("پیشنهاد یافت نشد");
  if (suggestion.status !== "PENDING") throw badRequest("این پیشنهاد قبلاً تصمیم‌گیری شده است");

  try {
    let result: Record<string, unknown>;
    switch (suggestion.kind) {
      case "META_DESC":
        result = await applyArticleMeta(suggestion);
        break;
      case "ALT_TEXT":
        result = await applyImageAlt(suggestion);
        break;
      case "FAQ":
        result = await applyFaq(suggestion);
        break;
      case "INTERNAL_LINK":
        result = await applyInternalLink(suggestion);
        break;
      case "META_TITLE":
      case "CONTENT_IDEA":
        throw badRequest("این نوع پیشنهاد فقط راهنماست و مستقیم اعمال نمی‌شود");
      default:
        throw badRequest("نوع پیشنهاد نامعتبر است");
    }
    const updated = await db.growthAiSuggestion.update({
      where: { id },
      data: { status: "APPLIED", appliedAt: new Date(), appliedResultJson: JSON.stringify(result) },
    });
    return updated;
  } catch (err) {
    await db.growthAiSuggestion.update({
      where: { id },
      data: {
        status: "FAILED",
        appliedResultJson: JSON.stringify({ error: err instanceof Error ? err.message : "خطای نامشخص" }),
      },
    }).catch(() => {});
    throw err;
  }
}

/** Reject a suggestion (administrator action). */
export async function rejectSuggestion(user: Pick<SafeUser, "role">, id: string) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  const suggestion = await db.growthAiSuggestion.findUnique({ where: { id } });
  if (!suggestion) throw notFound("پیشنهاد یافت نشد");
  return db.growthAiSuggestion.update({ where: { id }, data: { status: "REJECTED" } });
}

/** Dismiss (hide without rejecting) — same as reject but softer semantics. */
export async function dismissSuggestion(user: Pick<SafeUser, "role">, id: string) {
  if (!isAdmin(user)) throw forbidden("این بخش فقط برای مدیران سامانه است");
  return db.growthAiSuggestion.update({ where: { id }, data: { status: "DISMISSED" } });
}
