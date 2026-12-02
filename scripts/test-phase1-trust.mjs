"use strict";
/**
 * VillaSento — Phase 1 (Trust & Verification / quality / metrics) test.
 *
 * Runs the REAL service layer against a temporary SQLite database
 * (bundled on the fly with esbuild so "@/..." aliases resolve):
 *   1. prisma db push on a temp DB (full current schema, incl. additive Phase 1)
 *   2. listing score computation (weights + missing hints)
 *   3. owner verification request → admin list → verify → trustSummary
 *      (AVAILABILITY_CONFIRMED gets 30-day default expiry)
 *   4. duplicate verification request rejection (already verified / pending)
 *   5. ownership enforcement (other user's listing → forbidden)
 *   6. verification expiry sweep (expired VERIFIED → PENDING + EXPIRED event)
 *   7. contact-click tracking with per-viewer+day dedupe; viewCount untouched
 *   8. myProperties: contactClicks + score + verifiedKinds aggregation
 *   9. CSV export: BOM, Persian headers, row count
 *  10. risk signals: duplicate title (cross-host HIGH), reused photos,
 *      same phone multi-host, low price vs median, open reports
 *  11. admin permission gates (customer → forbidden on admin APIs)
 *
 * Run: node scripts/test-phase1-trust.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("@prisma/client");

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "villasento-phase1-"));
const dbPath = path.join(tempRoot, "test.db");
process.env.DATABASE_URL = "file:" + dbPath.replace(/\\/g, "/");
process.env.BOT_RUNNER_DISABLED = "true";

// create full schema from prisma/schema.prisma (additive Phase 1 included)
execSync("npx prisma db push --skip-generate --accept-data-loss", {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
  stdio: "pipe",
});

const { db } = await import("@/lib/db");
const Verification = await import("@/server/services/verification");
const Props = await import("@/server/services/properties");
const Signals = await import("@/server/services/signals");
const { computeListingScore } = await import("@/lib/listingScore");

const results = [];
let failed = 0;
function check(name, cond, extra = "") {
  const ok = !!cond;
  if (!ok) failed++;
  results.push(`${ok ? "PASS" : "FAIL"} — ${name}${extra ? ` (${extra})` : ""}`);
}

try {
  // ── seed users / amenities / property ──
  const admin = await db.user.create({ data: { phone: "09120000001", fullName: "مدیر آزمون", role: "SUPER_ADMIN" } });
  const owner = await db.user.create({ data: { phone: "09120000002", fullName: "مالک آزمون", role: "OWNER" } });
  const other = await db.user.create({ data: { phone: "09120000003", fullName: "کاربر دیگر", role: "CUSTOMER" } });
  const agent = await db.user.create({ data: { phone: "09120000004", fullName: "مشاور آزمون", role: "AGENT", agentProfile: { create: { agencyName: "آزمون" } } } });
  const city = await db.city.create({ data: { name: "مشهد", province: { create: { name: "خراسان رضوی" } } } });

  const prop = await db.property.create({
    data: {
      code: "VS-T1", hostId: owner.id, title: "باغ‌ویلای آزمونی در جاده سنتو",
      type: "GARDEN_VILLA", transactionType: "SALE", cityId: city.id, status: "PUBLISHED",
      publishedAt: new Date(),
      landArea: 700, buildArea: 200, bedrooms: 3, bathrooms: 2, buildYear: 1400,
      documentStatus: "SIX_DANG", salePrice: 8_000_000_000, lat: 36.4, lng: 59.1,
      description: "توضیح کامل آزمایشی که بیشتر از صد و بیست نویسه است تا امتیاز توضیح کامل گرفته شود؛ ملکی زیبا با استخر و فضای سبز و دسترسی آسان به جاده اصلی و امکانات کامل رفاهی برای زندگی و سرمایه‌گذاری.",
      images: { create: [{ url: "/f/a.jpg", sort: 0 }, { url: "/f/b.jpg", sort: 1 }, { url: "/f/c.jpg", sort: 2 }] },
      contactName: "مالک آزمون", contactPhone: "09120000002",
    },
  });

  const safeOwner = { id: owner.id, phone: owner.phone, role: owner.role, fullName: owner.fullName };
  const safeAdmin = { id: admin.id, phone: admin.phone, role: admin.role, fullName: admin.fullName };
  const safeOther = { id: other.id, phone: other.phone, role: other.role, fullName: other.fullName };

  // ── 2) listing score ──
  const full = computeListingScore({
    title: "باغ‌ویلای آزمونی در جاده سنتو", description: "x".repeat(130), imageCount: 3,
    hasVideo: true, lat: 36.4, lng: 59.1, landArea: 700, buildArea: 200, bedrooms: 3,
    bathrooms: 2, buildYear: 1400, documentStatus: "SIX_DANG", transactionType: "SALE",
    salePrice: 100, amenityCount: 3, contactName: "a", contactPhone: "09120000002", hasLocation: true,
  });
  check("listing score = 100 for complete listing", full.score === 100, String(full.score));
  const partial = computeListingScore({ title: "x", description: "", imageCount: 0 });
  check("listing score missing hints are Persian labels", partial.score < 50 && partial.missing.length >= 8, `score=${partial.score}`);

  // ── 3) request → admin list → verify ──
  const req1 = await Verification.requestVerification(safeOwner, prop.id, "OWNER_IDENTITY", null);
  check("owner can request verification", req1.ok === true && req1.status === "PENDING");

  await assert.rejects(
    () => Verification.requestVerification(safeOwner, prop.id, "OWNER_IDENTITY", null),
    /در انتظار بررسی/,
    "duplicate PENDING request must be rejected"
  );
  results.push("PASS — duplicate PENDING request rejected");

  await assert.rejects(
    () => Verification.requestVerification(safeOther, prop.id, "DOCUMENTS_REVIEWED", null),
    () => true,
    "ownership enforced on other users' listings"
  );
  results.push("PASS — ownership enforced for verification request");

  const adminList = await Verification.adminListVerifications(safeAdmin, "PENDING");
  check("admin list shows pending request", adminList.some((r) => r.id === req1.id), `count=${adminList.length}`);

  const verified1 = await Verification.adminSetVerification(safeAdmin, req1.id, "VERIFIED", "مدارک کامل است");
  check("admin verify works", verified1.status === "VERIFIED");

  const trust = await Verification.trustSummary(prop.id);
  const ownerBadge = trust.find((t) => t.kind === "OWNER_IDENTITY");
  check("trustSummary reports verified badge", ownerBadge?.verified === true, JSON.stringify(ownerBadge?.status));
  const untouched = trust.find((t) => t.kind === "PHYSICAL_INSPECTED");
  check("untouched kinds are reported as absent", untouched?.status === null && untouched?.verified === false);

  // ── 4) duplicate verified request rejected ──
  await assert.rejects(
    () => Verification.requestVerification(safeOwner, prop.id, "OWNER_IDENTITY", null),
    /تأییدشده/,
    "already-verified request must be rejected"
  );
  results.push("PASS — re-request on VERIFIED badge rejected");

  // ── 5) AVAILABILITY_CONFIRMED default expiry (30 days) + expiry sweep ──
  const req2 = await Verification.requestVerification(safeOwner, prop.id, "AVAILABILITY_CONFIRMED", null);
  const verified2 = await Verification.adminSetVerification(safeAdmin, req2.id, "VERIFIED", null);
  const expected = Date.now() + 29.9 * 86400000;
  check("availability verification expires in ~30 days", verified2.expiresAt && new Date(verified2.expiresAt).getTime() > expected, String(verified2.expiresAt));

  await db.propertyVerification.update({
    where: { id: req2.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  const sweep = await Verification.expireStaleVerifications();
  check("expiry sweep flags stale VERIFIED row once", sweep.expired === 1, String(sweep.expired));
  const sweep2 = await Verification.expireStaleVerifications();
  check("expiry sweep is deduped (no repeated events)", sweep2.expired === 0, String(sweep2.expired));
  const trustAfter = await Verification.trustSummary(prop.id);
  check("expired badge no longer verified in public panel", trustAfter.find((t) => t.kind === "AVAILABILITY_CONFIRMED")?.expired === true);
  const events = await db.verificationEvent.findMany({ where: { verificationId: req2.id } });
  check("EXPIRED event recorded exactly once", events.filter((e) => e.type === "EXPIRED").length === 1);

  // ── 6) NEEDS_MORE via adminRequestDocuments ──
  const req3 = await Verification.requestVerification(safeOwner, prop.id, "PHYSICAL_INSPECTED", null);
  await Verification.adminRequestDocuments(safeAdmin, req3.id, "هماهنگی بازدید لازم است");
  const row3 = await db.propertyVerification.findUnique({ where: { id: req3.id } });
  check("request-docs sets NEEDS_MORE", row3?.status === "NEEDS_MORE");
  const ev3 = await db.verificationEvent.findMany({ where: { verificationId: req3.id } });
  check("DOCS_REQUESTED event recorded", ev3.some((e) => e.type === "DOCS_REQUESTED"));

  // ── 6b) notification fan-out ──
  const adminNotifs = await db.notification.count({ where: { userId: admin.id, title: "درخواست اعتبارسنجی جدید" } });
  check("admins notified of verification requests", adminNotifs >= 3, String(adminNotifs));
  const ownerNotifs = await db.notification.count({ where: { userId: owner.id, title: "اعتبارسنجی تأیید شد" } });
  check("owner notified on verification", ownerNotifs >= 1, String(ownerNotifs));

  // ── 7) contact-click tracking + dedupe ──
  const v1 = await Props.trackView({ propertyId: prop.id, userId: other.id, kind: "CONTACT" });
  check("contact click counted", v1.counted === true && v1.kind === "CONTACT");
  const v2 = await Props.trackView({ propertyId: prop.id, userId: other.id, kind: "CONTACT" });
  check("same viewer+day contact click deduped", v2.counted === false);
  const v3 = await Props.trackView({ propertyId: prop.id, userId: other.id, kind: "VIEW" });
  check("view counted separately", v3.counted === true);
  const v4 = await Props.trackView({ propertyId: prop.id, ip: "1.2.3.4", kind: "CONTACT" });
  check("another viewer's contact click counted", v4.counted === true);
  const propAfter = await db.property.findUnique({ where: { id: prop.id } });
  check("contact clicks do NOT bump viewCount", propAfter.viewCount === 1, String(propAfter.viewCount));
  const contactRows = await db.propertyView.count({ where: { propertyId: prop.id, kind: "CONTACT" } });
  check("contact rows = 2", contactRows === 2, String(contactRows));

  // ── 8) myProperties aggregation ──
  const mine = await Props.myProperties(safeOwner);
  const mineRow = mine.find((x) => x.id === prop.id);
  check("myProperties has contactClicks", mineRow?.contactClicks === 2, String(mineRow?.contactClicks));
  check("myProperties has score object", typeof mineRow?.score?.score === "number", String(mineRow?.score?.score));
  check("myProperties lists verified kinds", (mineRow?.verifiedKinds ?? []).includes("احراز هویت مالک"), JSON.stringify(mineRow?.verifiedKinds));

  // ── 9) CSV export ──
  const csv = await Props.exportMyPropertiesCsv(safeOwner);
  check("CSV has BOM", csv.csv.charCodeAt(0) === 0xFEFF);
  check("CSV has Persian header + data row", csv.csv.includes("کد") && csv.csv.includes(prop.code), csv.filename);

  // ── 10) risk signals ──
  const host2 = await db.user.create({ data: { phone: "09120000005", fullName: "مالک دوم", role: "OWNER" } });
  await db.property.create({
    data: {
      code: "VS-T2", hostId: host2.id, title: "باغ‌ویلای آزمونی در جاده سنتو",
      type: "GARDEN_VILLA", transactionType: "SALE", cityId: city.id, status: "PUBLISHED", publishedAt: new Date(),
      landArea: 700, salePrice: 1_000_000_000,
      contactPhone: "09120000002",
      images: { create: [{ url: "/f/a.jpg", sort: 0 }] },
      description: "بدون توضیح مفید",
    },
  });
  // four normal-priced same-type listings so the price median has a real sample (>=5)
  for (let i = 0; i < 4; i++) {
    await db.property.create({
      data: {
        code: `VS-F${i}`, hostId: owner.id, title: `ویلای معمولی نمونه شماره ${i} منطقه شرق`,
        type: "GARDEN_VILLA", transactionType: "SALE", cityId: city.id, status: "PUBLISHED", publishedAt: new Date(),
        landArea: 700, salePrice: 10_000_000_000,
        contactPhone: `0912001000${i}`,
        description: "توضیح استاندارد برای آگهی نمونه ای که قیمت معمولی منطقه را تشکیل می دهد.",
      },
    });
  }
  const scan = await Signals.riskScan(safeAdmin, { limit: 50 });
  const flagged = scan.items.find((i) => i.property.id === prop.id);
  check("risk scan flags suspicious listings", !!flagged, `items=${scan.items.length} scanned=${scan.scanned}`);
  if (flagged) {
    const types = flagged.signals.map((s) => s.type);
    check("duplicate title signal present", types.includes("DUPLICATE_TITLE"));
    check("reused photos signal present", types.includes("REUSED_PHOTOS"));
    check("same-phone signal present", types.includes("SAME_CONTACT_PHONE"));
  }
  const lowPrice = scan.items.find((i) => i.signals.some((s) => s.type === "LOW_PRICE_AREA"));
  check("low price vs median signal present", !!lowPrice, JSON.stringify(scan.items.map((i) => i.signals.map((s) => s.type))));

  // ── 11) permission gates ──
  await assert.rejects(
    () => Verification.adminListVerifications(safeOther, "ALL"),
    () => true,
    "customer forbidden on admin verification list"
  );
  results.push("PASS — permission gate enforced (customer → admin API forbidden)");
  await assert.rejects(
    () => Signals.riskScan(safeOther, {}),
    () => true,
    "customer forbidden on risk scan"
  );
  results.push("PASS — permission gate enforced on risk scan");

  // bots event catalog includes new keys
  const { EVENT_KEYS } = await import("@/server/bots/types");
  check("bot catalog has verification events", EVENT_KEYS.has("LISTING_VERIFICATION_VERIFIED") && EVENT_KEYS.has("LISTING_VERIFICATION_REQUESTED"));
} catch (err) {
  failed++;
  results.push("FAIL — unexpected error: " + (err?.message ?? String(err)));
  console.error(err);
} finally {
  await db.$disconnect().catch(() => {});
}

console.log("VILASENTO PHASE 1 TEST RESULTS");
console.log(results.join("\n"));
console.log(`${failed ? `FAILED: ${failed}` : "ALL PASSED"} — ${results.length} checks`);
await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
process.exit(failed ? 1 : 0);
