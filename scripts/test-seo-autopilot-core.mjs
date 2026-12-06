import assert from "node:assert/strict";
import { auditSeoHtmlPage } from "../src/server/seo-autopilot/html-audit.ts";
import { createSeoFindingFingerprint } from "../src/server/seo-autopilot/fingerprint.ts";
import { scoreSeoPriority } from "../src/server/seo-autopilot/scoring.ts";

const base = {
  url: "https://www.vilasento.ir/property/villa-sample",
  siteOrigin: "https://www.vilasento.ir",
  status: 200,
  sitemapListed: true,
};

const validHtml = `
<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <title>خرید ویلا در مشهد | ویلاسنتو</title>
  <meta name="description" content="مشاهده آگهی‌های واقعی ویلا در مشهد و بررسی جزئیات هر ملک در ویلاسنتو.">
  <meta property="og:title" content="خرید ویلا در مشهد | ویلاسنتو">
  <meta property="og:description" content="مشاهده آگهی‌های واقعی ویلا در مشهد و بررسی جزئیات هر ملک در ویلاسنتو.">
  <meta property="og:image" content="https://www.vilasento.ir/og-cover.png">
  <link rel="canonical" href="https://www.vilasento.ir/property/villa-sample">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"RealEstateListing"}</script>
</head>
<body>
  <h1>خرید ویلا در مشهد</h1>
  <img src="/villa.webp" alt="نمای ویلای ثبت‌شده">
  <a href="/region/santoo-road">جاده سنتو</a>
  <a href="https://example.com/outbound">لینک خارجی</a>
  <a href="tel:09120000000">تماس</a>
</body>
</html>`;

const valid = auditSeoHtmlPage({ ...base, html: validHtml });
assert.equal(valid.findings.length, 0, "valid page should not produce rule findings");
assert.deepEqual(valid.internalLinks, ["https://www.vilasento.ir/region/santoo-road"]);
assert.equal(valid.metrics.titleLength > 0, true);
assert.equal(valid.metrics.h1Count, 1);
assert.equal(valid.metrics.imagesMissingAlt, 0);
assert.equal(valid.metrics.jsonLdBlocks, 1);
console.log("✓ valid metadata, canonical, H1, image alt and JSON-LD");

const missing = auditSeoHtmlPage({
  ...base,
  html: '<html><head><meta name="robots" content="noindex"></head><body><img src="/x.webp" alt=""><a href="/account">حساب</a></body></html>',
});
const missingRules = new Set(missing.findings.map((item) => item.ruleId));
for (const rule of [
  "metadata.title.missing",
  "metadata.description.missing",
  "canonical.missing",
  "indexability.noindex_in_sitemap",
  "content.h1.missing",
  "images.alt.missing",
]) {
  assert.equal(missingRules.has(rule), true, `expected finding: ${rule}`);
}
assert.equal(missing.metrics.imagesMissingAlt, 1);
console.log("✓ missing metadata, canonical, indexability, H1 and image alt");

const invalidSchema = auditSeoHtmlPage({
  ...base,
  html: '<title>عنوان معتبر</title><meta name="description" content="توضیح معتبر برای صفحه"><link rel="canonical" href="/property/villa-sample"><h1>عنوان</h1><script type="application/ld+json">{bad json}</script>',
});
assert.equal(invalidSchema.findings.some((item) => item.ruleId === "schema.jsonld.invalid"), true);
console.log("✓ malformed JSON-LD detection");

const mismatch = auditSeoHtmlPage({
  ...base,
  html: '<title>عنوان</title><meta name="description" content="توضیح معتبر برای صفحه"><link rel="canonical" href="https://example.com/property/villa-sample"><h1>عنوان</h1>',
});
assert.equal(mismatch.findings.some((item) => item.ruleId === "canonical.offsite"), true);
console.log("✓ off-site canonical detection");

// ── New autonomous rules: duplicate title/canonical, OG, heading hierarchy ──
const ogMeta = '<meta property="og:title" content="t"><meta property="og:description" content="d"><meta property="og:image" content="i">';
const duplicateTags = auditSeoHtmlPage({
  ...base,
  html: `<title>عنوان اول</title><title>عنوان دوم</title><meta name="description" content="توضیح معتبر برای صفحه">${ogMeta}<link rel="canonical" href="/property/villa-sample"><link rel="canonical" href="/property/villa-sample-2"><h1>عنوان</h1>`,
});
const duplicateRules = new Set(duplicateTags.findings.map((item) => item.ruleId));
assert.equal(duplicateRules.has("metadata.title.multiple"), true);
assert.equal(duplicateRules.has("canonical.duplicate"), true);
console.log("✓ duplicate title and canonical detection");

const ogMissing = auditSeoHtmlPage({
  ...base,
  html: '<title>عنوان</title><meta name="description" content="توضیح معتبر برای صفحه"><link rel="canonical" href="/property/villa-sample"><h1>عنوان</h1>',
});
const ogFinding = ogMissing.findings.find((item) => item.ruleId === "social.og.missing");
assert.ok(ogFinding, "missing Open Graph metadata must be reported");
assert.match(String(ogFinding.evidence.missingOpenGraph ?? ""), /og:title/);
const ogComplete = auditSeoHtmlPage({
  ...base,
  html: `<title>عنوان</title><meta name="description" content="توضیح معتبر برای صفحه">${ogMeta}<link rel="canonical" href="/property/villa-sample"><h1>عنوان</h1>`,
});
assert.equal(ogComplete.findings.some((item) => item.ruleId === "social.og.missing"), false, "complete OG metadata must not be reported");
console.log("✓ Open Graph completeness check (property attribute supported)");

const hierarchy = auditSeoHtmlPage({
  ...base,
  html: '<title>عنوان</title><meta name="description" content="توضیح معتبر برای صفحه">' + ogMeta + '<link rel="canonical" href="/property/villa-sample"><h2>زیرعنوان</h2><h1>عنوان اصلی</h1>',
});
assert.equal(hierarchy.findings.some((item) => item.ruleId === "content.heading_hierarchy"), true);
console.log("✓ invalid heading hierarchy detection");

const errorPage = auditSeoHtmlPage({ ...base, status: 404, html: "<title>Not found</title>" });
assert.equal(errorPage.findings.some((item) => item.ruleId === "http.error"), true);
console.log("✓ HTTP error detection");

const firstFingerprint = createSeoFindingFingerprint("metadata.title.missing", base.url);
const sameFingerprint = createSeoFindingFingerprint("metadata.title.missing", base.url + "?utm_source=test#top");
const otherRuleFingerprint = createSeoFindingFingerprint("canonical.missing", base.url);
const otherPathFingerprint = createSeoFindingFingerprint("metadata.title.missing", base.url + "/other");
assert.equal(firstFingerprint, sameFingerprint, "query and fragment must not create duplicate issue identities");
assert.notEqual(firstFingerprint, otherRuleFingerprint);
assert.notEqual(firstFingerprint, otherPathFingerprint);
assert.match(firstFingerprint, /^[a-f0-9]{64}$/);
assert.throws(() => createSeoFindingFingerprint("bad rule", base.url), /ruleId/);
assert.throws(() => createSeoFindingFingerprint("metadata.title.missing", "/relative/path"), /absolute URL/);
console.log("✓ stable and validated finding fingerprints");

const maxScore = scoreSeoPriority({
  impact: 30, confidence: 25, coverage: 20, businessFit: 15, remediationEase: 10,
});
assert.equal(maxScore.score, 100);
const penalized = scoreSeoPriority({
  impact: 20, confidence: 15, coverage: 10, businessFit: 10, remediationEase: 5, riskPenalty: 15,
});
assert.equal(penalized.score, 45);
assert.match(penalized.explanation, /امتیاز اولویت داخلی/);
assert.throws(() => scoreSeoPriority({
  impact: 31, confidence: 10, coverage: 10, businessFit: 10, remediationEase: 5,
}), /between 0 and 30/);
assert.throws(() => scoreSeoPriority({
  impact: Number.NaN, confidence: 10, coverage: 10, businessFit: 10, remediationEase: 5,
}), /finite number/);
console.log("✓ explainable priority scoring, risk deduction and input validation");

assert.throws(() => auditSeoHtmlPage({
  ...base, status: 99, html: "",
}), /HTTP status/);
assert.throws(() => auditSeoHtmlPage({
  ...base, url: "https://attacker.example/page", html: "",
}), /siteOrigin/);
console.log("✓ crawler input validation and same-origin constraint");

console.log("\nSEO Autopilot core tests passed.");
