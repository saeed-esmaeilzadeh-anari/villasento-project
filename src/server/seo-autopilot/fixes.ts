import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { audit } from "@/server/audit";
import { ApiError, forbidden } from "@/server/http";
import { getSetting } from "@/server/settings";
import type { SafeUser } from "@/server/session";
import { auditUrls } from "./crawler";
import type { SeoRuleFinding } from "./types";
import { isSeoAiEnhancementAvailable, seoAiExplain } from "./ai";

/**
 * Deterministic SEO fix engine.
 *
 * Classification model (Master requirement §6):
 *  - AUTO_SAFE    — applied and verified automatically; every relevant value
 *                   comes from verified page data, the original value is stored,
 *                   the change is audit-logged and rolled back when validation
 *                   fails.
 *  - NEEDS_REVIEW — stored as a proposal for the administrator; never applied
 *                   automatically (canonical/robots/sitemap/content changes).
 *  - FORBIDDEN    — never generated and never applied: prices, areas, ownership,
 *                   legal data, addresses, amenities and any user-submitted
 *                   property fact stay untouched. Fake reviews/ratings/stats are
 *                   never invented.
 */

export type SeoFixKind = "AUTO_SAFE" | "NEEDS_REVIEW" | "FORBIDDEN";

export const MAX_AUTO_FIXES_PER_RUN = 5;
export const MAX_AUTO_FIXES_PER_DAY = 20;
export const AI_ENRICHMENT_LIMIT_PER_RUN = 10;

/** Defensive registry of change targets that must never be proposed. */
const FORBIDDEN_RULE_PATTERNS = [/price/i, /fact/i, /ownership/i, /legal/i, /review/i, /rating/i, /address/i];

const ARTICLE_PATH = /^\/article\/[^/]+\/?$/;
const EXCERPT_MIN_LENGTH = 40;
const EXCERPT_MAX_LENGTH = 160;

/** The only target the fix engine is allowed to write to, and only when empty. */
type FixTargetType = "NONE" | "ARTICLE_EXCERPT";

export function classifyFix(ruleId: string, url: string): SeoFixKind {
  const cleanRule = String(ruleId ?? "");
  if (FORBIDDEN_RULE_PATTERNS.some((pattern) => pattern.test(cleanRule))) return "FORBIDDEN";

  let pathname = "";
  try {
    pathname = new URL(url).pathname;
  } catch {
    return "NEEDS_REVIEW";
  }

  // Safe: a missing meta description on an article page can be generated from
  // the article's own verified content. The excerpt DB field is only ever
  // written when it is EMPTY, so manually authored metadata is never touched.
  if (cleanRule === "metadata.description.missing" && ARTICLE_PATH.test(pathname)) {
    return "AUTO_SAFE";
  }
  return "NEEDS_REVIEW";
}

export function fixDedupeKey(ruleId: string, url: string): string {
  return createHash("sha256").update(`${ruleId}\u0000${url}`, "utf8").digest("hex");
}

function stripHtml(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

const SENTENCE_END = /[.!؟?…]|\s—\s/;

/** Deterministic Persian excerpt from the article's own verified content. */
export function generateArticleExcerptFromContent(content: string, maxLength = EXCERPT_MAX_LENGTH): string {
  const text = stripHtml(String(content ?? ""));
  if (!text) return "";
  if (text.length <= maxLength) return text;

  const window = text.slice(0, maxLength);
  let cut = -1;
  for (const match of window.matchAll(new RegExp(SENTENCE_END, "g"))) {
    const index = (match.index ?? 0) + match[0].length;
    if (index >= EXCERPT_MIN_LENGTH && index <= maxLength) cut = index;
  }
  if (cut < EXCERPT_MIN_LENGTH) {
    const lastSpace = window.lastIndexOf(" ");
    cut = lastSpace >= EXCERPT_MIN_LENGTH ? lastSpace : maxLength;
  }
  return window.slice(0, cut).trim();
}

function excerptIsValid(value: string): boolean {
  return (
    value.length >= EXCERPT_MIN_LENGTH &&
    value.length <= EXCERPT_MAX_LENGTH &&
    !/<[^>]*>/.test(value) &&
    value.trim() === value
  );
}

function articleSlugFromUrl(url: string): string | null {
  try {
    const match = ARTICLE_PATH.exec(new URL(url).pathname);
    return match ? decodeURIComponent(match[0].split("/")[2] ?? "") : null;
  } catch {
    return null;
  }
}

function humanTitleFor(finding: SeoRuleFinding, kind: SeoFixKind): string {
  if (kind === "AUTO_SAFE") return `اصلاح خودکار امن: ${finding.title}`;
  if (kind === "NEEDS_REVIEW") return `پیشنهاد نیازمند بررسی مدیر: ${finding.title}`;
  return `تغییر ممنوعه: ${finding.title}`;
}

export type ProposeResult = {
  proposed: number;
  refreshed: number;
  skippedForbidden: number;
  aiEnhanced: number;
};

/**
 * Create/refresh fix proposals for the findings of one audit run.
 * Re-running never inflates duplicates: existing PROPOSED rows are refreshed,
 * admin decisions (REJECTED/DISMISSED) and completed fixes (VERIFIED) are
 * respected, and FAILED/ROLLED_BACK rows may be retried on the next run.
 */
export async function proposeFixesForFindings(
  findings: SeoRuleFinding[],
  options: { runId?: string; now?: Date } = {},
): Promise<ProposeResult> {
  const now = options.now ?? new Date();
  const result: ProposeResult = { proposed: 0, refreshed: 0, skippedForbidden: 0, aiEnhanced: 0 };
  const proposedRows: { id: string; url: string; ruleTitle: string; ruleDescription: string; evidence: Record<string, string | number | boolean | null> }[] = [];

  for (const finding of findings.slice(0, 200)) {
    const kind = classifyFix(finding.ruleId, finding.url);
    if (kind === "FORBIDDEN") {
      result.skippedForbidden += 1;
      continue;
    }

    let targetType: FixTargetType = "NONE";
    let proposedValue = "";
    let explanation =
      kind === "NEEDS_REVIEW"
        ? "این تغییر روی نمایه‌گذاری یا محتوای صفحه اثر می‌گذارد؛ فقط پس از تأیید مدیر اعمال می‌شود."
        : "";

    if (kind === "AUTO_SAFE") {
      targetType = "ARTICLE_EXCERPT";
      const slug = articleSlugFromUrl(finding.url);
      const article = slug
        ? await db.article.findUnique({ where: { slug }, select: { id: true, excerpt: true, content: true, isPublished: true } })
        : null;
      if (!article || !article.isPublished || article.excerpt.trim().length > 0) {
        // The page description may come from other verified data; nothing to
        // auto-fix without an empty, DB-backed target — propose for review.
        targetType = "NONE";
      } else {
        proposedValue = generateArticleExcerptFromContent(article.content);
        explanation = "توضیحات متا به‌صورت خودکار از متن تأییدشدهٔ همین مقاله ساخته می‌شود؛ مقدار فعلی خالی است و مقدار قبلی برای بازگشت ذخیره می‌شود.";
        if (!excerptIsValid(proposedValue)) {
          proposedValue = "";
          targetType = "NONE";
          explanation = "محتوای مقاله برای تولید توضیحات متای امن کافی نیست؛ پیشنهاد برای بررسی مدیر ثبت می‌شود.";
        }
      }
    }

    const dedupeKey = fixDedupeKey(finding.ruleId, finding.url);
    const existing = await db.seoFix.findUnique({ where: { dedupeKey }, select: { id: true, status: true } });

    if (existing && ["REJECTED", "DISMISSED", "VERIFIED"].includes(existing.status)) {
      // Respect the administrator's earlier decision / completed fix.
      continue;
    }

    const data = {
      ruleId: finding.ruleId,
      url: finding.url,
      kind,
      targetType,
      targetId: null as string | null,
      title: humanTitleFor(finding, kind),
      proposedValue,
      explanation,
      validationJson: JSON.stringify({ severity: finding.severity, observedAt: now.toISOString() }),
    };

    if (!existing) {
      const created = await db.seoFix.create({
        data: { dedupeKey, status: "PROPOSED", runId: options.runId ?? null, ...data },
        select: { id: true },
      });
      proposedRows.push({
        id: created.id,
        url: finding.url,
        ruleTitle: finding.title,
        ruleDescription: finding.description,
        evidence: finding.evidence,
      });
      result.proposed += 1;
    } else if (["PROPOSED"].includes(existing.status)) {
      await db.seoFix.update({ where: { id: existing.id }, data: { ...data, runId: options.runId ?? null } });
      result.refreshed += 1;
      proposedRows.push({
        id: existing.id,
        url: finding.url,
        ruleTitle: finding.title,
        ruleDescription: finding.description,
        evidence: finding.evidence,
      });
    } else {
      // FAILED / ROLLED_BACK → allow a fresh attempt on the next run.
      await db.seoFix.update({ where: { id: existing.id }, data: { ...data, status: "PROPOSED", runId: options.runId ?? null } });
      result.refreshed += 1;
      proposedRows.push({
        id: existing.id,
        url: finding.url,
        ruleTitle: finding.title,
        ruleDescription: finding.description,
        evidence: finding.evidence,
      });
    }
  }

  // Optional AI enrichment on top of the deterministic proposals.
  if (isSeoAiEnhancementAvailable() && proposedRows.length) {
    for (const row of proposedRows.slice(0, AI_ENRICHMENT_LIMIT_PER_RUN)) {
      const aiText = await seoAiExplain({
        ruleTitle: row.ruleTitle,
        ruleDescription: row.ruleDescription,
        url: row.url,
        evidence: row.evidence,
      });
      if (aiText) {
        await db.seoFix.update({
          where: { id: row.id },
          data: { aiEnhanced: true, explanation: aiText.slice(0, 600) },
        });
        result.aiEnhanced += 1;
      }
    }
  }

  return result;
}

export type ApplyFixSummary = {
  attempted: number;
  applied: number;
  verified: number;
  rolledBack: number;
  failed: number;
};

type VerifyOutcome = { ok: true } | { ok: false; reason: string };

async function verifyFixOnPage(
  siteOrigin: string,
  url: string,
  fetcher?: (input: string | URL, init?: RequestInit) => Promise<Response>,
): Promise<VerifyOutcome> {
  try {
    const batch = await auditUrls(siteOrigin, [url], { fetcher, concurrency: 1, timeoutMs: 10_000 });
    const page = batch.pages[0];
    if (!page) {
      const reason = batch.errors[0]?.message ?? "صفحه برای اعتبارسنجی قابل دریافت نبود";
      return { ok: false, reason };
    }
    if (page.audit.metrics.descriptionLength > 0) return { ok: true };
    return { ok: false, reason: "توضیحات متا پس از اعمال اصلاح در صفحه یافت نشد" };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "اعتبارسنجی صفحه ناموفق بود" };
  }
}

/**
 * Post-apply verification shared by the automatic and admin paths: re-fetch
 * the page through the same-origin crawler and roll the change back when the
 * expected result is missing or the page cannot be validated.
 */
async function verifyAndFinalizeAppliedFix(
  fixId: string,
  siteOrigin: string,
  now: Date,
  fetcher?: (input: string | URL, init?: RequestInit) => Promise<Response>,
): Promise<VerifyOutcome> {
  const fix = await db.seoFix.findUnique({ where: { id: fixId } });
  if (!fix || !fix.targetId) return { ok: false, reason: "رکورد اصلاح یا مقصد اعمال یافت نشد" };

  const verification = await verifyFixOnPage(siteOrigin, fix.url, fetcher);
  if (verification.ok) {
    await db.seoFix.update({
      where: { id: fixId },
      data: {
        status: "VERIFIED",
        verifiedAt: now,
        validationJson: JSON.stringify({ verified: true, at: now.toISOString() }),
      },
    });
    return verification;
  }

  await db.$transaction(
    async (tx) => {
      await tx.article.update({ where: { id: fix.targetId! }, data: { excerpt: fix.originalValue } });
      await tx.seoFix.update({
        where: { id: fixId },
        data: {
          status: "ROLLED_BACK",
          rolledBackAt: now,
          validationJson: JSON.stringify({
            verified: false,
            reason: verification.reason,
            at: now.toISOString(),
          }),
        },
      });
    },
    { maxWait: 30_000, timeout: 60_000 },
  );
  await audit({
    actorId: null,
    action: "SEO_FIX_ROLLED_BACK",
    entity: "Article",
    entityId: fix.targetId,
    meta: { fixId, url: fix.url, reason: verification.reason },
  }).catch(() => {});
  return verification;
}

/**
 * Apply AUTO_SAFE proposals automatically (bounded): backup original value,
 * apply in a transaction, audit-log, re-fetch the page to verify and roll back
 * when validation fails. NEEDS_REVIEW rows are never touched here.
 */
export async function applySafeFixes(
  options: {
    runId?: string;
    now?: Date;
    siteOrigin?: string;
    fetcher?: (input: string | URL, init?: RequestInit) => Promise<Response>;
    maxFixes?: number;
  } = {},
): Promise<ApplyFixSummary> {
  const now = options.now ?? new Date();
  const summary: ApplyFixSummary = { attempted: 0, applied: 0, verified: 0, rolledBack: 0, failed: 0 };

  const autoFixEnabled = (await getSetting("seoAutopilot.autoFix")) !== "false";
  if (!autoFixEnabled) return summary;

  const dayAgo = new Date(now.getTime() - 24 * 60 * 60_000);
  const appliedToday = await db.seoFix.count({ where: { status: "VERIFIED", verifiedAt: { gte: dayAgo } } });
  const budget = Math.max(0, MAX_AUTO_FIXES_PER_DAY - appliedToday);
  const limit = Math.min(options.maxFixes ?? MAX_AUTO_FIXES_PER_RUN, budget);
  if (limit <= 0) return summary;

  const candidates = await db.seoFix.findMany({
    where: { kind: "AUTO_SAFE", status: "PROPOSED", targetType: "ARTICLE_EXCERPT" },
    orderBy: { createdAt: "asc" },
    take: limit,
  });

  for (const fix of candidates) {
    summary.attempted += 1;
    const slug = articleSlugFromUrl(fix.url);
    const article = slug ? await db.article.findUnique({ where: { slug }, select: { id: true, excerpt: true } }) : null;

    if (!article) {
      await db.seoFix.update({
        where: { id: fix.id },
        data: {
          status: "FAILED",
          validationJson: JSON.stringify({ error: "مقالهٔ هدف پیدا نشد", at: now.toISOString() }),
        },
      });
      summary.failed += 1;
      continue;
    }
    if (article.excerpt.trim().length > 0) {
      // Manual metadata exists — auto-apply is forbidden by design.
      await db.seoFix.update({
        where: { id: fix.id },
        data: {
          status: "FAILED",
          originalValue: article.excerpt,
          validationJson: JSON.stringify({
            error: "مقدار دستی موجود است؛ بازنویسی خودکار مجاز نیست",
            at: now.toISOString(),
          }),
        },
      });
      summary.failed += 1;
      continue;
    }
    if (!excerptIsValid(fix.proposedValue)) {
      await db.seoFix.update({
        where: { id: fix.id },
        data: {
          status: "FAILED",
          validationJson: JSON.stringify({ error: "مقدار پیشنهادی معتبر نیست", at: now.toISOString() }),
        },
      });
      summary.failed += 1;
      continue;
    }

    try {
      await db.$transaction(
        async (tx) => {
          await tx.article.update({
            where: { id: article.id },
            data: { excerpt: fix.proposedValue },
          });
          await tx.seoFix.update({
            where: { id: fix.id },
            data: {
              status: "APPLIED",
              targetId: article.id,
              originalValue: "", // the original was empty
              appliedAt: now,
              runId: options.runId ?? fix.runId,
            },
          });
        },
        { maxWait: 30_000, timeout: 60_000 },
      );
      summary.applied += 1;
      await audit({
        actorId: null,
        action: "SEO_FIX_AUTO_APPLIED",
        entity: "Article",
        entityId: article.id,
        meta: { fixId: fix.id, ruleId: fix.ruleId, url: fix.url, targetField: "excerpt" },
      }).catch(() => {});
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 400);
      await db.seoFix.update({
        where: { id: fix.id },
        data: { status: "FAILED", validationJson: JSON.stringify({ error: message, at: now.toISOString() }) },
      }).catch(() => {});
      summary.failed += 1;
      continue;
    }

    // Post-apply verification against the live page; rollback on any failure.
    const verification = await verifyAndFinalizeAppliedFix(
      fix.id,
      options.siteOrigin ?? new URL(fix.url).origin,
      now,
      options.fetcher,
    );
    if (verification.ok) summary.verified += 1;
    else summary.rolledBack += 1;
  }

  return summary;
}

/** Admin: apply a NEEDS_REVIEW/AUTO_SAFE proposal that targets ARTICLE_EXCERPT. */
export async function applyFixForAdmin(user: SafeUser, fixId: string): Promise<ApplyFixSummary> {
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") {
    throw forbidden("اعمال اصلاحات سئو فقط برای مدیران مجاز است");
  }
  const fix = await db.seoFix.findUnique({ where: { id: fixId } });
  if (!fix) throw new ApiError(404, "اصلاح سئو پیدا نشد");
  if (fix.targetType !== "ARTICLE_EXCERPT") {
    throw new ApiError(400, "این پیشنهاد هدف قابل اعمال خودکاری ندارد؛ طبق توضیح آن اقدام دستی لازم است");
  }
  if (fix.status !== "PROPOSED") throw new ApiError(409, "این اصلاح در وضعیت قابل اعمال نیست");

  const slug = articleSlugFromUrl(fix.url);
  const article = slug ? await db.article.findUnique({ where: { slug }, select: { id: true, excerpt: true } }) : null;
  if (!article) throw new ApiError(404, "مقالهٔ هدف پیدا نشد");
  if (article.excerpt.trim().length > 0 && article.excerpt !== fix.originalValue) {
    throw new ApiError(409, "محتوای دستی جدید ثبت شده است؛ اعمال خودکار متوقف شد");
  }

  const now = new Date();
  await db.$transaction(
    async (tx) => {
      await tx.article.update({ where: { id: article.id }, data: { excerpt: fix.proposedValue } });
      await tx.seoFix.update({
        where: { id: fix.id },
        data: { status: "APPLIED", targetId: article.id, appliedAt: now, originalValue: fix.originalValue },
      });
    },
    { maxWait: 30_000, timeout: 60_000 },
  );
  await audit({
    actorId: user.id,
    action: "SEO_FIX_APPLIED_BY_ADMIN",
    entity: "Article",
    entityId: article.id,
    meta: { fixId: fix.id, ruleId: fix.ruleId, url: fix.url },
  });

  const verification = await verifyAndFinalizeAppliedFix(
    fix.id,
    new URL(fix.url).origin,
    now,
  );
  return {
    attempted: 1,
    applied: 1,
    verified: verification.ok ? 1 : 0,
    rolledBack: verification.ok ? 0 : 1,
    failed: 0,
  };
}

/** Admin: reject a proposal — it will not be re-created on future runs. */
export async function rejectFixForAdmin(user: SafeUser, fixId: string) {
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") {
    throw forbidden("مدیریت اصلاحات سئو فقط برای مدیران مجاز است");
  }
  const fix = await db.seoFix.findUnique({ where: { id: fixId } });
  if (!fix) throw new ApiError(404, "اصلاح سئو پیدا نشد");
  if (!["PROPOSED", "FAILED", "ROLLED_BACK"].includes(fix.status)) {
    throw new ApiError(409, "این اصلاح در وضعیت قابل رد نیست");
  }
  const updated = await db.seoFix.update({ where: { id: fixId }, data: { status: "REJECTED" } });
  await audit({
    actorId: user.id,
    action: "SEO_FIX_REJECTED",
    entity: "SeoFix",
    entityId: fixId,
    meta: { ruleId: fix.ruleId, url: fix.url },
  });
  return updated;
}

/** Admin: roll back an applied/verified fix to its stored original value. */
export async function rollbackFixForAdmin(user: SafeUser, fixId: string) {
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") {
    throw forbidden("بازگردانی اصلاحات سئو فقط برای مدیران مجاز است");
  }
  const fix = await db.seoFix.findUnique({ where: { id: fixId } });
  if (!fix) throw new ApiError(404, "اصلاح سئو پیدا نشد");
  if (!["APPLIED", "VERIFIED"].includes(fix.status) || !fix.targetId) {
    throw new ApiError(409, "این اصلاح قابل بازگردانی نیست");
  }
  const article = await db.article.findUnique({ where: { id: fix.targetId }, select: { id: true } });
  if (!article) throw new ApiError(404, "مقالهٔ هدف برای بازگردانی پیدا نشد");

  const now = new Date();
  await db.$transaction(
    async (tx) => {
      await tx.article.update({ where: { id: fix.targetId! }, data: { excerpt: fix.originalValue } });
      await tx.seoFix.update({
        where: { id: fixId },
        data: { status: "ROLLED_BACK", rolledBackAt: now },
      });
    },
    { maxWait: 30_000, timeout: 60_000 },
  );
  await audit({
    actorId: user.id,
    action: "SEO_FIX_ROLLED_BACK_BY_ADMIN",
    entity: "Article",
    entityId: fix.targetId,
    meta: { fixId, url: fix.url },
  });
  return db.seoFix.findUnique({ where: { id: fixId } });
}
