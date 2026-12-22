/**
 * Smart Retargeting regression suite (pure node — no browser, no network).
 *
 * Verifies the security/consent contracts that must NEVER regress:
 *  1. The 14-event catalog + GA4 param whitelist + PII scrubbing
 *  2. Template interpolation (HTML-escaped variables, unknown keys untouched)
 *  3. Deterministic dedupe keys (same input → same key, UNIQUE enforcement)
 *  4. Notification URL sanitization (open-redirect / XSS guards)
 *  5. Push payload parsing (SW contract, same shape server→SW)
 *  6. Provider config resolution env gating (env.ts)
 *  7. Source-level wiring: layout mounts (single GA4 init!), admin section,
 *     API routes, service workers, bootstrap tables, package deps
 *
 * Run: npm run test:retargeting
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import fsSync from "node:fs";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const results = [];
let failed = 0;
function check(name, cond, extra = "") {
  const ok = !!cond;
  if (!ok) failed++;
  results.push({ name, ok, extra });
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || !extra ? "" : " — " + extra}`);
}

// ── 1) Pure contract tests (types.ts — dependency-free) ──
const rt = await import("../src/lib/retargeting/types.ts");

check("14 approved retargeting events", rt.RETARGETING_EVENTS.length === 14, `got ${rt.RETARGETING_EVENTS.length}`);
check("event name validator accepts catalog", rt.isRetargetingEventName("view_listing") && rt.isRetargetingEventName("campaign_return_visit"));
check("event name validator rejects unknown", !rt.isRetargetingEventName("page_view") && !rt.isRetargetingEventName("drop table"));
check("GA4 whitelist has exactly 6 params", rt.GA4_PARAM_WHITELIST.length === 6);
check("PII: Iranian mobile dropped", rt.looksLikePii("تماس با 09123456789"));
check("PII: email dropped", rt.looksLikePii("user@example.com"));
check("PII: clean text kept", !rt.looksLikePii("ویلا ساحلی با استخر"));
check("scrub drops PII keys, keeps safe", (() => {
  const out = rt.scrubEventProps({ listing_id: "abc123", phone: "09123456789", note: "ویلای دو خوابه" });
  return out.listing_id === "abc123" && out.note === "ویلای دو خوابه" && out.phone === undefined;
})());
check("GA4 params are whitelist-only", (() => {
  const out = rt.toGa4Params({ listing_id: "p1", hacker_key: "x", phone: "09123456789" });
  return out.listing_id === "p1" && out.hacker_key === undefined && out.phone === undefined;
})());

const tpl = rt.interpolateTemplate("ملک {title} در {region}", { title: "<b>ویلا</b>", region: "کیش" });
check("template interpolates + HTML-escapes", tpl.includes("&lt;b&gt;ویلا&lt;/b&gt;") && tpl.includes("کیش"), tpl);
check("template unknown vars untouched", rt.interpolateTemplate("{code}", {}) === "{code}");

check("dedupe key deterministic", rt.buildDedupeKey("price_drop", "user1", "once") === rt.buildDedupeKey("price_drop", "user1", "once"));
check("dedupe key daily differs by day window", rt.buildDedupeKey("e", "u", "daily") !== rt.buildDedupeKey("e", "u", "once"));
check("dedupe key neutralizes injection", !rt.buildDedupeKey("x'; DROP", "u", "once").includes("'"));

check("URL sanitizer blocks open redirect", rt.sanitizeNotificationUrl("https://evil.example/phish") === "/");
check("URL sanitizer blocks protocol-relative", rt.sanitizeNotificationUrl("//evil.example") === "/");
check("URL sanitizer keeps same-site path", rt.sanitizeNotificationUrl("/property/abc?x=1") === "/property/abc?x=1");
check("URL sanitizer keeps same-origin absolute", rt.sanitizeNotificationUrl("https://www.vilasento.ir/property/abc", "https://www.vilasento.ir") === "/property/abc");

const payload = rt.parsePushPayload({ title: "سلام", body: "متن", url: "https://evil.example", eventKey: "price_drop" });
check("push payload forces same-site URL", payload && payload.url === "/", JSON.stringify(payload));
check("push payload rejects missing title", rt.parsePushPayload({ body: "x" }) === null);

check("Tehran day key is YYYY-MM-DD", /^\d{4}-\d{2}-\d{2}$/.test(rt.tehranDayKey(new Date("2026-12-21T12:00:00Z"))));
check("scenario catalog has 6 + campaign keys", rt.NOTIFICATION_SCENARIOS.length === 7 && rt.isNotificationScenarioKey("price_drop"));

// ── 2) Config resolution (env gating, no secrets leak) ──
const cfgModule = await import("../src/lib/retargeting/env.ts");
const savedEnv = { ...process.env };
process.env.WEBPUSH_VAPID_PUBLIC_KEY = "PUBL1C";
process.env.WEBPUSH_VAPID_PRIVATE_KEY = "PR1VATE";
process.env.RETARGETING_PUSH_PROVIDER = "webpush";
check("webpush configured when both keys present", cfgModule.webpushConfigured());
check("public config exposes ONLY the public key", (() => {
  const c = cfgModule.publicClientConfig();
  return c.webpush.vapidPublicKey === "PUBL1C" && !JSON.stringify(c).includes("PR1VATE");
})());
process.env.FIREBASE_SERVICE_ACCOUNT_B64 = "{}";
delete process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
check("fcm unconfigured without client config", !cfgModule.fcmConfigured());
process.env.NEXT_PUBLIC_FIREBASE_API_KEY = "AIza";
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = "demo";
process.env.NEXT_PUBLIC_FIREBASE_APP_ID = "1:2:web:3";
check("fcm configured with server+client", cfgModule.fcmConfigured());
process.env = savedEnv;

// ── 3) Source-level wiring assertions ──
const [
  layoutSrc, adminViewSrc, retargetingViewSrc, adminRtRouteSrc, instrumentationSrc,
  ga4LibSrc, swSrc, fcmSwSrc, osWorkerSrc, pushCardSrc, trackerSrc,
  schemaSrc, bootstrapSrc, pkgSrc, botInboundSrc, messengerLinkSrc,
  pushRouteSrc, eventsRouteSrc, botsRouteSrc, consentSrc, notificationSrc,
  campaignSrc, schedulerSrc, healthSrc, webpushSrc, fcmSrc, onesignalSrc,
  audienceSrc, templateSrc, configSrc,
] = await Promise.all([
  read("../src/app/layout.tsx"),
  read("../src/views/AdminView.tsx"),
  read("../src/views/admin/Retargeting.tsx"),
  read("../src/app/api/admin/retargeting/route.ts"),
  read("../src/instrumentation.ts"),
  read("../src/lib/analytics/ga4.ts"),
  read("../public/sw.js"),
  read("../public/firebase-messaging-sw.js"),
  read("../public/OneSignalSDKWorker.js"),
  read("../src/components/retargeting/PushOptInCard.tsx"),
  read("../src/components/analytics/RetargetingEventTracker.tsx"),
  read("../prisma/schema.prisma"),
  read("../scripts/retargeting-bootstrap.cjs"),
  read("../package.json"),
  read("../src/server/bots/inbound.ts"),
  read("../src/lib/retargeting/messenger-link.ts"),
  read("../src/app/api/retargeting/push/[action]/route.ts"),
  read("../src/app/api/retargeting/events/route.ts"),
  read("../src/app/api/retargeting/bots/[action]/route.ts"),
  read("../src/lib/retargeting/consent-service.ts"),
  read("../src/lib/retargeting/notification-service.ts"),
  read("../src/lib/retargeting/campaign-service.ts"),
  read("../src/lib/retargeting/scheduler.ts"),
  read("../src/lib/retargeting/health.ts"),
  read("../src/lib/retargeting/providers/webpush.ts"),
  read("../src/lib/retargeting/providers/fcm.ts"),
  read("../src/lib/retargeting/providers/onesignal.ts"),
  read("../src/lib/retargeting/audience-service.ts"),
  read("../src/lib/retargeting/template-service.ts"),
  read("../src/lib/retargeting/config.ts"),
]);

// GA4: reused, never re-initialized
check("layout keeps single GA4 init (existing pattern intact)", layoutSrc.includes("google-analytics-init") && layoutSrc.includes("send_page_view: false"));
check("ga4.ts never re-initializes gtag", !ga4LibSrc.includes("gtag/js") && !ga4LibSrc.includes("googletagmanager.com"));
check("ga4.ts uses the existing gtag queue", ga4LibSrc.includes("window.gtag") || ga4LibSrc.includes("w.gtag"));
check("GA4 PII guard wired into forwarding", ga4LibSrc.includes("toGa4Params"));

// Client stack
check("layout mounts RetargetingEventTracker + PushOptInCard", layoutSrc.includes("<RetargetingEventTracker />") && layoutSrc.includes("<PushOptInCard />"));
check("SW push handler + notificationclick attribution", swSrc.includes("notificationclick") && swSrc.includes("ntf_click"));
check("FCM SW is the official compat importScripts pattern", fcmSwSrc.includes("firebase-messaging-compat.js"));
check("OneSignal worker is the official bridge", osWorkerSrc.includes("OneSignalSDK.sw.js"));
check("push card: modular firebase ESM imports only", pushCardSrc.includes('import("firebase/app")') && pushCardSrc.includes('import("firebase/messaging")') && !pushCardSrc.includes("firebase-compat"));
check("push card: mutual-exclusion provider guard", pushCardSrc.includes("rtActivePushProvider"));
check("OneSignal adapter avoids paid features", onesignalSrc.includes("isSafari: false") && onesignalSrc.includes("include_player_ids"));

// Admin dashboard (12 sections present)
for (const label of ["کمپین‌ها", "مخاطبان", "رویدادها", "FCM", "OneSignal", "GA4", "تلگرام", "بله", "قالب‌ها", "تاریخچه ارسال", "رضایت کاربران", "سلامت ارائه‌دهندگان"]) {
  check(`admin tab «${label}»`, retargetingViewSrc.includes(label));
}
check("admin nav entry registered", adminViewSrc.includes("بازاریابی هوشمند و بازگشت مشتری") && adminViewSrc.includes("RetargetingSection"));
check("admin API dedicated retargeting route wired", adminRtRouteSrc.includes("view=overview") && adminRtRouteSrc.includes("campaign.create"));

// Consent enforcement everywhere
check("notification-service enforces push consent gate", notificationSrc.includes("canNotifyPush") && notificationSrc.includes("getPreference"));
check("messenger delivery enforces per-channel consent", messengerLinkSrc.includes("canNotifyMessenger"));
check("push subscribe enforces active-provider match", pushRouteSrc.includes("resolveActivePushProvider"));
check("events endpoint scrubs PII server-side", eventsRouteSrc.includes("recordEvent") && !eventsRouteSrc.includes("props: JSON.stringify(body"));
check("bot /stop opt-out hook in webhook inbound", botInboundSrc.includes("handleMessengerStop"));
check("user link codes use dedicated table", messengerLinkSrc.includes("retargetingLinkCode"));

// Prisma + bootstrap + settings
for (const model of ["PushSubscription", "NotificationPreference", "RetargetingConsent", "RetargetingEvent", "RetargetingTemplate", "RetargetingAudience", "RetargetingCampaign", "RetargetingDelivery"]) {
  check(`schema model ${model}`, schemaSrc.includes(`model ${model}`));
  check(`bootstrap table ${model}`, bootstrapSrc.includes(`CREATE TABLE IF NOT EXISTS "${model}"`));
}
check("bootstrap creates RetargetingLinkCode", bootstrapSrc.includes('CREATE TABLE IF NOT EXISTS "RetargetingLinkCode"'));
check("standalone retargeting bootstrap wired", fsSync.existsSync(new URL("../scripts/retargeting-bootstrap.cjs", import.meta.url)));
check("scheduler registered in instrumentation", instrumentationSrc.includes("registerRetargetingScheduler"));
check("retargeting setting defaults self-contained", configSrc.includes("RETARGETING_SETTING_DEFAULTS") && configSrc.includes("retargeting.pushProvider") && configSrc.includes("retargeting.frequencyCapPerDay"));
check("campaign service supports immediate stop", campaignSrc.includes("stopRequested"));
check("scheduler has Tehran daily window", schedulerSrc.includes("Asia/Tehran") || schedulerSrc.includes("tehranMinutesOfDay"));
check("audience service has 8 builtin audiences", audienceSrc.match(/slug: "/g)?.length >= 8);
check("package has retargeting test script", pkgSrc.includes("test:retargeting"));
check("package declares firebase/web-push deps", pkgSrc.includes('"firebase"') && pkgSrc.includes('"firebase-admin"') && pkgSrc.includes('"web-push"'));
const fcmDocSrc = await read("../docs/retargeting/fcm.md");
const readmeDocSrc = await read("../docs/retargeting/README.md");
check("env documentation covers all retargeting vars", fcmDocSrc.includes("FIREBASE_SERVICE_ACCOUNT_B64") && fcmDocSrc.includes("NEXT_PUBLIC_FIREBASE_VAPID_KEY") && readmeDocSrc.includes("VAPID"));
const onesignalDocSrc = await read("../docs/retargeting/onesignal.md");
check("onesignal doc covers REST key + free-plan caps", onesignalDocSrc.includes("ONESIGNAL_REST_API_KEY") && onesignalDocSrc.includes("مشترک در هر ارسال"));

// Docs present
const docsReadme = await read("../docs/retargeting/README.md");
check("retargeting docs index", docsReadme.includes("GA4") && docsReadme.includes("VAPID"));

// ── Summary ──
console.log(`\n${failed ? "FAILED" : "PASSED"} — ${results.length - failed}/${results.length} checks`);
if (failed) process.exit(1);
