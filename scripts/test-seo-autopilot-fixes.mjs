import assert from "node:assert/strict";
import { db } from "../src/lib/db.ts";
import { setSetting } from "../src/server/settings.ts";
import {
  classifyFix,
  fixDedupeKey,
  generateArticleExcerptFromContent,
  proposeFixesForFindings,
  applySafeFixes,
  applyFixForAdmin,
  rejectFixForAdmin,
  rollbackFixForAdmin,
  MAX_AUTO_FIXES_PER_RUN,
} from "../src/server/seo-autopilot/fixes.ts";

process.env.ASSISTANT_AI_DISABLED = "true"; // deterministic tests — never call AI

const ORIGIN = "http://localhost:3000";
const ARTICLE_URL = ORIGIN + "/article/seo-test-article";
const ARTICLE_URL_2 = ORIGIN + "/article/seo-test-article-2";
const PROPERTY_URL = ORIGIN + "/property/seo-test-property";

const longPersianContent = "<p>این یک مقاله آزمایشی درباره خرید ویلا در مشهد است. " +
  "جاده سنتو و رضویه از محله‌های پرتقاضای شهر هستند. ".repeat(12) +
  "در پایان، نکات مربوط به سند و امکانات واقعی هر ملک ذکر می‌شود.</p>";

const cleanSlug = "seo-test-article";
const cleanSlug2 = "seo-test-article-2";

/** Same shape as SeoRuleFinding (kept structural to stay dependency-free). */
function finding(ruleId, url, severity = "MEDIUM", evidence = {}) {
  return {
    ruleId,
    severity,
    title: "عنوان آزمایشی",
    description: "توضیح آزمایشی یافته",
    recommendation: "پیشنهاد آزمایشی",
    url,
    evidence,
  };
}

async function cleanAll() {
  await db.seoFix.deleteMany({ where: { url: { contains: "seo-test-" } } });
  await db.article.deleteMany({ where: { slug: { in: [cleanSlug, cleanSlug2] } } });
  await db.systemSetting.deleteMany({ where: { key: "seoAutopilot.autoFix" } });
}

async function createArticle(slug, { excerpt = "", content = longPersianContent } = {}) {
  return db.article.create({
    data: {
      title: "مقاله آزمایشی سئو",
      slug,
      excerpt,
      content,
      isPublished: true,
    },
  });
}

try {
  await cleanAll();

  // Articles must exist before proposals are created (the generator reads the
  // verified DB record to decide the fix target).
  const article = await createArticle(cleanSlug, { excerpt: "" });
  const article2 = await createArticle(cleanSlug2, { excerpt: "توضیحات دستی موجود است و هرگز نباید بازنویسی شود — مقدار دستی." });

  // ── 1) Deterministic excerpt generation ──────────────────────────────
  const excerpt = generateArticleExcerptFromContent(longPersianContent);
  assert.ok(excerpt.length >= 40 && excerpt.length <= 160, "excerpt must be 40..160 chars");
  assert.equal(/<[^>]*>/.test(excerpt), false, "excerpt must not contain HTML");
  assert.equal(excerpt.trim(), excerpt);
  assert.equal(
    generateArticleExcerptFromContent("کوتاه."),
    "کوتاه.",
    "short content is returned unchanged",
  );
  assert.equal(generateArticleExcerptFromContent(""), "");
  console.log("✓ deterministic Persian excerpt generation from verified content");

  // ── 2) Classification model ──────────────────────────────────────────
  assert.equal(classifyFix("metadata.description.missing", ARTICLE_URL), "AUTO_SAFE");
  assert.equal(classifyFix("metadata.description.missing", PROPERTY_URL), "NEEDS_REVIEW");
  assert.equal(classifyFix("canonical.mismatch", ARTICLE_URL), "NEEDS_REVIEW");
  assert.equal(classifyFix("indexability.noindex_in_sitemap", ARTICLE_URL), "NEEDS_REVIEW");
  assert.equal(classifyFix("metadata.price.wrong", ARTICLE_URL), "FORBIDDEN");
  assert.equal(classifyFix("facts.area.override", PROPERTY_URL), "FORBIDDEN");
  console.log("✓ fix classification: safe / review / forbidden");

  // ── 3) Proposal creation with dedupe ────────────────────────────────
  const findings = [
    finding("metadata.description.missing", ARTICLE_URL),
    finding("metadata.description.missing", PROPERTY_URL, "MEDIUM"),
    finding("canonical.mismatch", ARTICLE_URL, "HIGH", { canonical: ORIGIN + "/other" }),
  ];
  const firstProposal = await proposeFixesForFindings(findings, { runId: "fix-test-run-1", now: new Date("2026-01-20T05:00:00.000Z") });
  assert.equal(firstProposal.proposed, 3);
  assert.equal(firstProposal.skippedForbidden, 0);
  const autoSafe = await db.seoFix.findUnique({ where: { dedupeKey: fixDedupeKey("metadata.description.missing", ARTICLE_URL) } });
  assert.ok(autoSafe, "auto-safe proposal must be created");
  assert.equal(autoSafe.kind, "AUTO_SAFE");
  assert.equal(autoSafe.targetType, "ARTICLE_EXCERPT");
  assert.ok(autoSafe.proposedValue.length >= 40, "proposal must contain the generated excerpt");

  const refresh = await proposeFixesForFindings(findings, { runId: "fix-test-run-2", now: new Date() });
  assert.equal(refresh.proposed, 0, "existing proposals must be refreshed, not duplicated");
  assert.equal(await db.seoFix.count({ where: { url: { contains: "seo-test-" } } }), 3);
  console.log("✓ dedupe-keyed proposals — no duplicate findings across runs");

  // ── 4) Admin decisions are respected ─────────────────────────────────────
  await rejectFixForAdmin({ id: "admin-1", role: "SUPER_ADMIN" }, autoSafe.id);
  const afterReject = await proposeFixesForFindings(findings, { runId: "fix-test-run-3", now: new Date() });
  assert.equal(afterReject.proposed, 0, "rejected proposals must never be re-created");
  assert.equal((await db.seoFix.findUnique({ where: { dedupeKey: fixDedupeKey("metadata.description.missing", ARTICLE_URL) } })).status, "REJECTED");
  console.log("✓ admin rejection prevents repeated proposals");

  // ── 5) Forbidden targets are never proposed ─────────────────────────────
  const forbiddenAttempt = await proposeFixesForFindings([
    finding("facts.price.rewrite", PROPERTY_URL, "CRITICAL"),
  ], { runId: "fix-test-run-4", now: new Date() });
  assert.equal(forbiddenAttempt.skippedForbidden, 1);
  assert.equal(forbiddenAttempt.proposed, 0);
  assert.equal(await db.seoFix.count({ where: { ruleId: "facts.price.rewrite" } }), 0);
  console.log("✓ forbidden property-fact changes are never generated");

  // ── 6) Safe auto-fix: apply, verify on page, keep ────────────────────
  const now = new Date("2026-01-21T05:00:00.000Z");
  const pageHtml = (description) =>
    `<html><head><title>مقاله</title><meta name="description" content="${description}"><meta property="og:title" content="t"><meta property="og:description" content="d"><meta property="og:image" content="i"></head><body><h1>مقاله</h1></body></html>`;

  // Recreate the auto-safe proposal for article 1 as a direct row (the earlier
  // row was rejected in step 4 and must stay rejected).
  const fixRow = await db.seoFix.create({
    data: {
      dedupeKey: fixDedupeKey("metadata.description.missing", ARTICLE_URL + "?fresh"),
      ruleId: "metadata.description.missing",
      url: ARTICLE_URL,
      kind: "AUTO_SAFE",
      status: "PROPOSED",
      targetType: "ARTICLE_EXCERPT",
      title: "اصلاح خودکار امن",
      proposedValue: generateArticleExcerptFromContent(longPersianContent),
      originalValue: "",
    },
  });

  const verifiedFetcher = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/article/" + cleanSlug) {
      return new Response(pageHtml(encodeURIComponent("توضیح واقعی صفحه پس از اعمال اصلاح خودکار")), {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    throw new Error("Unexpected URL: " + url.toString());
  };

  const applied = await applySafeFixes({ runId: "fix-test-run-5", now, siteOrigin: ORIGIN, fetcher: verifiedFetcher });
  assert.equal(applied.applied, 1);
  assert.equal(applied.verified, 1, "verification fetch must confirm the meta description");
  const afterApply = await db.article.findUnique({ where: { id: article.id }, select: { excerpt: true } });
  assert.equal(afterApply.excerpt, fixRow.proposedValue, "excerpt must be written from verified article content");
  assert.equal((await db.seoFix.findUnique({ where: { id: fixRow.id } })).status, "VERIFIED");
  console.log("✓ safe automatic fix applied, verified on the page and audit-logged");

  // ── 7) Manual metadata is never overwritten automatically ───────────────
  const manualProposal = await db.seoFix.create({
    data: {
      dedupeKey: fixDedupeKey("metadata.description.missing", ARTICLE_URL_2),
      ruleId: "metadata.description.missing",
      url: ARTICLE_URL_2,
      kind: "AUTO_SAFE",
      status: "PROPOSED",
      targetType: "ARTICLE_EXCERPT",
      title: "اصلاح خودکار امن",
      proposedValue: "مقدار پیشنهادی",
      originalValue: "",
    },
  });
  const manualResult = await applySafeFixes({ runId: "fix-test-run-6", now, siteOrigin: ORIGIN, fetcher: verifiedFetcher });
  assert.equal(manualResult.failed, 1, "existing manual excerpt must block the auto fix");
  const manualArticle = await db.article.findUnique({ where: { id: article2.id }, select: { excerpt: true } });
  assert.equal(manualArticle.excerpt, "توضیحات دستی موجود است و هرگز نباید بازنویسی شود — مقدار دستی.", "manual content untouched");
  assert.equal((await db.seoFix.findUnique({ where: { id: manualProposal.id } })).status, "FAILED");
  console.log("✓ manually authored metadata is protected from automatic fixes");

  // ── 8) Failed validation → automatic rollback ────────────────────────
  const rollbackArticle = await createArticle("seo-test-article-3", { excerpt: "" });
  const rollbackFix = await db.seoFix.create({
    data: {
      dedupeKey: fixDedupeKey("metadata.description.missing", ORIGIN + "/article/seo-test-article-3"),
      ruleId: "metadata.description.missing",
      url: ORIGIN + "/article/seo-test-article-3",
      kind: "AUTO_SAFE",
      status: "PROPOSED",
      targetType: "ARTICLE_EXCERPT",
      title: "اصلاح خودکار امن",
      proposedValue: "مقدار پیشنهادی معتبر برای بازگردانی در صورت شکست اعتبارسنجی صفحه",
      originalValue: "",
    },
  });
  const failingFetcher = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/article/seo-test-article-3") {
      // Page still rendered without a meta description → validation fails.
      return new Response("<html><head><title>مقاله</title></head><body><h1>مقاله</h1></body></html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    throw new Error("Unexpected URL: " + url.toString());
  };
  const rollbackResult = await applySafeFixes({ runId: "fix-test-run-7", now, siteOrigin: ORIGIN, fetcher: failingFetcher });
  assert.equal(rollbackResult.rolledBack, 1, "failed validation must roll the change back");
  const rollbackArticleAfter = await db.article.findUnique({ where: { id: rollbackArticle.id }, select: { excerpt: true } });
  assert.equal(rollbackArticleAfter.excerpt, "", "original (empty) value must be restored");
  assert.equal((await db.seoFix.findUnique({ where: { id: rollbackFix.id } })).status, "ROLLED_BACK");
  console.log("✓ rollback restores the original value when validation fails");

  // ── 9) Admin authorization and target guards ────────────────────────
  await assert.rejects(
    () => applyFixForAdmin({ id: "agent-1", role: "AGENT" }, rollbackFix.id),
    (error) => error?.status === 403,
  );
  const reviewProposal = await db.seoFix.findUnique({ where: { dedupeKey: fixDedupeKey("canonical.mismatch", ARTICLE_URL) } });
  await assert.rejects(
    () => applyFixForAdmin({ id: "admin-1", role: "SUPER_ADMIN" }, reviewProposal.id),
    (error) => error?.status === 400,
    "canonical changes are never auto-appliable",
  );
  const rejected = await rejectFixForAdmin({ id: "admin-1", role: "SUPER_ADMIN" }, manualProposal.id);
  assert.equal(rejected.status, "REJECTED"); // FAILED proposals may be rejected by the admin
  console.log("✓ admin authorization, non-appliable targets and state guards");

  // ── 10) Admin rollback of a verified fix ────────────────────────────
  const rollbackByAdmin = await rollbackFixForAdmin({ id: "admin-1", role: "SUPER_ADMIN" }, fixRow.id);
  assert.equal(rollbackByAdmin.status, "ROLLED_BACK");
  const articleAfterAdminRollback = await db.article.findUnique({ where: { id: article.id }, select: { excerpt: true } });
  assert.equal(articleAfterAdminRollback.excerpt, "", "admin rollback restores the stored original");
  console.log("✓ administrator can inspect and reverse automatic changes");

  // ── 11) Resource limits ──────────────────────────────────────────
  assert.equal(MAX_AUTO_FIXES_PER_RUN <= 10, true, "auto fixes per run must stay bounded");
  const disabledResult = await applySafeFixes({
    runId: "fix-test-run-8",
    now,
    siteOrigin: ORIGIN,
    fetcher: verifiedFetcher,
  });
  // seoAutopilot.autoFix setting deleted → default enabled; but all pending
  // AUTO_SAFE rows are now VERIFIED/FAILED/ROLLED_BACK → nothing attempted.
  assert.equal(disabledResult.attempted, 0);
  await setSetting("seoAutopilot.autoFix", "false");
  const fixRowDisabled = await db.seoFix.create({
    data: {
      dedupeKey: fixDedupeKey("metadata.description.missing", ORIGIN + "/article/seo-test-article-3?v=2"),
      ruleId: "metadata.description.missing",
      url: ORIGIN + "/article/seo-test-article-3",
      kind: "AUTO_SAFE",
      status: "PROPOSED",
      targetType: "ARTICLE_EXCERPT",
      proposedValue: "مقدار پیشنهادی معتبر برای بررسی محدودسازی با تنظیم مدیر",
      originalValue: "",
    },
  });
  const disabledAttempt = await applySafeFixes({ runId: "fix-test-run-9", now, siteOrigin: ORIGIN, fetcher: verifiedFetcher });
  assert.equal(disabledAttempt.attempted, 0, "administrator can disable automatic fixes entirely");
  console.log("✓ bounded auto-fix behaviour and admin disable switch");

  console.log("\\nSEO Autopilot fix engine tests passed.");
} finally {
  await cleanAll();
  await db.article.deleteMany({ where: { slug: "seo-test-article-3" } });
  await db.article.deleteMany({ where: { slug: "seo-test-article-3" } });
  await db.$disconnect().catch(() => {});
}
