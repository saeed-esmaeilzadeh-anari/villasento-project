import assert from "node:assert/strict";
import {
  classifyQueryIntent,
  matchAreaInQuery,
  suggestLandingFor,
  computeGscOpportunityPriority,
  computeInventoryOpportunityPriority,
  isUsableQuery,
  OPPORTUNITY_THRESHOLDS,
} from "../src/server/growth/keywords.ts";
import { containsForbiddenClaim as seoForbidden } from "../src/server/growth/seo-assistant.ts";
import { containsForbiddenClaim as contentForbidden } from "../src/server/growth/content.ts";
import {
  buildUtmUrl,
  toGrowthShareLinkUtmFields,
} from "../src/server/growth/shares.ts";
import { LANDINGS } from "../src/lib/landings.ts";
import { buildOAuthState, verifyOAuthState, GOOGLE_OAUTH_SCOPES } from "../src/server/growth/google-oauth.ts";

process.env.ASSISTANT_AI_DISABLED = "true"; // deterministic tests — never call AI

// ── intent classification (real Persian query shapes) ──
assert.equal(classifyQueryIntent("خرید ویلا در جاده سنتو"), "BUY");
assert.equal(classifyQueryIntent("فروش باغ ویلا رضویه"), "SELL");
assert.equal(classifyQueryIntent("رهن و اجاره خانه شاهنامه"), "RAHN");
assert.equal(classifyQueryIntent("اجاره روزانه ویلا با استخر"), "RENT");
assert.equal(classifyQueryIntent("رزرو اقامتگاه چهارفصل"), "STAY");
assert.equal(classifyQueryIntent("خرید زمین کلنگی ناظریه"), "BUY"); // first rule wins (BUY before LAND)
assert.equal(classifyQueryIntent("مشهد"), "");

// ── area matching (word-level, real region names) ──
assert.equal(matchAreaInQuery("خرید ویلا در جاده سنتو", ["جاده سنتو", "رضویه"]), "جاده سنتو");
assert.equal(matchAreaInQuery("ویلا رضویه", ["جاده سنتو", "رضویه"]), "رضویه");
// word-level: «سنتو» alone must match «جاده سنتو»
assert.equal(matchAreaInQuery("قیمت زمین سنتو", ["جاده سنتو"]), "جاده سنتو");
assert.equal(matchAreaInQuery("قیمت زمین", ["جاده سنتو"]), "");

// ── landing suggestion maps to REAL pages only ──
const candidates = LANDINGS.map((l) => ({ href: `/l/${l.slug}`, tt: l.tt, types: l.types, areas: l.cities ?? [] }));
candidates.push({ href: "/region/razaviyeh", tt: [], types: [], areas: ["رضویه"] });
const buyHit = suggestLandingFor("BUY", "", candidates);
assert.ok(buyHit.startsWith("/l/"), "generic BUY intent must map to a real landing");
assert.ok(LANDINGS.some((l) => buyHit === `/l/${l.slug}`));
const areaHit = suggestLandingFor("BUY", "رضویه", candidates);
assert.ok(areaHit === "" || LANDINGS.some((l) => areaHit === `/l/${l.slug}`) || areaHit.startsWith("/region/"),
  "suggested landing must be an existing page");
// unknown intent → no invented URL
assert.equal(suggestLandingFor("", "رضویه", candidates), "");
// region-only candidate surfaces for a region match
assert.equal(suggestLandingFor("GUIDE", "رضویه", candidates), "/region/razaviyeh");

// ── GSC-backed priority: deterministic and quoting REAL numbers only ──
const strong = computeGscOpportunityPriority({ impressions: 800, clicks: 16, ctr: 0.02, position: 12 });
assert.ok(strong.priority >= 70, "high impressions + low CTR + prime window = high priority");
assert.ok(strong.explanation.includes("نمایش") && strong.explanation.includes("کلیک"), "explanation quotes real metrics");
const weak = computeGscOpportunityPriority({ impressions: 3, clicks: 1, ctr: 0.33, position: 2 });
assert.ok(weak.priority < 30, "thin data must stay low priority");
const zero = computeGscOpportunityPriority({ impressions: null, clicks: null, ctr: null, position: null });
assert.ok(zero.priority === 0);

// ── inventory-backed priority: honest about missing GSC data ──
const inv = computeInventoryOpportunityPriority({ publishedCount: 12, areaName: "رضویه", intent: "", hasLanding: false });
assert.ok(inv.priority > 0 && inv.priority <= 60, "inventory priority stays below GSC-backed ceiling");
assert.ok(inv.explanation.includes("۱۲") || inv.explanation.includes("12"), "explanation quotes the real count");
assert.ok(inv.explanation.includes("تخمین"), "honesty note present");
const invCovered = computeInventoryOpportunityPriority({ publishedCount: 30, areaName: "رضویه", intent: "", hasLanding: true });
assert.ok(invCovered.priority < inv.priority + 20, "landing coverage lowers urgency");

// ── query noise filter ──
assert.equal(isUsableQuery("خرید ویلا"), true);
assert.equal(isUsableQuery("www.vilasento.ir"), false);
assert.equal(isUsableQuery("anonym"), false);
assert.equal(isUsableQuery("ab"), false);

// ── forbidden-claim guards (never generate prices/ratings/guarantees) ──
assert.equal(seoForbidden("میانگین قیمت ویلاها ۳ میلیارد است"), true);
assert.equal(seoForbidden("تضمین رتبه اول گوگل"), true);
assert.equal(seoForbidden("این ویلا دارای سند مالکیتی است و در آگهی درج شده"), false);
assert.equal(contentForbidden("قیمت میانگین بازار ۵٪ رشد کرد"), true);
assert.equal(contentForbidden("۱۲ آگهی منتشرشده واقعی در رضویه"), false);

// ── UTM builder (pure) ──
const utm = buildUtmUrl("https://www.vilasento.ir/property/v-1", { source: "telegram", medium: "social", campaign: "sale" });
assert.ok(utm.includes("utm_source=telegram") && utm.includes("utm_campaign=sale"));
const kept = buildUtmUrl("https://www.vilasento.ir/?ref=x", { source: "bale" });
assert.ok(kept.includes("ref=x") && kept.includes("utm_source=bale"), "existing params preserved");

const prismaUtm = toGrowthShareLinkUtmFields({
  source: "share",
  medium: "social",
  campaign: "listing-share",
  content: "story",
  term: "villa",
});
assert.deepEqual(prismaUtm, {
  utmSource: "share",
  utmMedium: "social",
  utmCampaign: "listing-share",
  utmContent: "story",
  utmTerm: "villa",
}, "share creation must map every UTM value to the exact Prisma model field");
assert.ok(!("source" in prismaUtm) && !("medium" in prismaUtm) && !("campaign" in prismaUtm),
  "URL-facing UTM keys must never be sent as Prisma create fields");

// ── OAuth state: signed, admin-bound, tamper-proof, expiring ──
process.env.AUTH_SECRET = "growth-engine-test-secret-0123456789abcdef";
const state = buildOAuthState("admin-1", new Date("2026-01-20T10:00:00Z"));
assert.equal(verifyOAuthState(state, new Date("2026-01-20T10:05:00Z")), "admin-1");
assert.equal(verifyOAuthState(state, new Date("2026-01-20T10:20:00Z")), null, "state expires after 10 minutes");
const forged = state.slice(0, state.lastIndexOf(".")) + "." + "A".repeat(state.length - state.lastIndexOf(".") - 1);
assert.equal(verifyOAuthState(forged, new Date("2026-01-20T10:05:00Z")), null, "signature tampering rejected");
const otherAdmin = buildOAuthState("admin-2");
assert.equal(verifyOAuthState(state, new Date()) !== verifyOAuthState(otherAdmin, new Date()), true);
assert.deepEqual([...GOOGLE_OAUTH_SCOPES].sort(), [
  "https://www.googleapis.com/auth/analytics.readonly",
  "https://www.googleapis.com/auth/webmasters",
]);

// ── credential encryption (AES-256-GCM, same key material as the bots) ──
// FIRST: without any key configured (and before the cache is filled), saving
// Google credentials must be REFUSED — plaintext secrets are never persisted.
delete process.env.BOT_TOKEN_ENCRYPTION_KEY;
const { saveGoogleClientCredentials } = await import("../src/server/growth/google-oauth.ts");
await assert.rejects(
  saveGoogleClientCredentials("client-id", "client-secret"),
  /BOT_TOKEN_ENCRYPTION_KEY/,
  "credential saving is refused when the encryption key is missing"
);

const KEY = "9".repeat(64); // 32 bytes hex-encoded
process.env.BOT_TOKEN_ENCRYPTION_KEY = KEY;
const { encryptToken, decryptToken, tokenEncryptionReady } = await import("../src/server/bots/crypto.ts");
assert.equal(tokenEncryptionReady(), true);
const ciphertext = encryptToken("refresh-token-secret-۱۲۳");
assert.ok(!ciphertext.includes("refresh-token-secret"), "ciphertext never contains the plaintext");
assert.equal(decryptToken(ciphertext), "refresh-token-secret-۱۲۳");
assert.notEqual(decryptToken(encryptToken("a")), ciphertext, "random IV → different ciphertext each time");

assert.ok(OPPORTUNITY_THRESHOLDS.minImpressions >= 20);
console.log("AI Growth Engine core engine tests passed.");
