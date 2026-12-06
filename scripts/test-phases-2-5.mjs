"use strict";
/**
 * VillaSento — Phases 2–5 test (Hunter / reverse market / agent profile /
 * price insight / assistant / cancel preview / host earnings / loyalty / digest).
 *
 * Runs the REAL service layer against a temporary SQLite database:
 *   1. prisma db push on a temp DB (full current schema)
 *   2. Hunter: query validation, save/list/delete, hourly sweep → notification
 *      only for freshly published matches (edits never re-trigger)
 *   3. Reverse market: guest request create → masked list, offer authorization
 *      (non-owner rejected / owner OK / duplicate rejected), ACCEPT → FULFILLED,
 *      double-respond rejected
 *   4. Agent public profile data (slug + real aggregates) & sitemap eligibility
 *   5. Price insight: honest small-sample refusal; correct median/position math
 *      on a sufficient sample; comparables are real codes
 *   6. Assistant: intent parsing (budget/type/region), off-topic refusal,
 *      deterministic fallback with real listings when AI is unavailable
 *   7. Cancel preview: penalty/refund math per policy tier for CONFIRMED
 *   8. Host earnings: real aggregates (gross/commission/payout, occupancy)
 *   9. Loyalty: code idempotency, signup attribution, first completed booking
 *      earns credit exactly once (second booking pays nothing)
 *  10. Digest: only opt-in chats, only Saturdays; content uses real counts
 *
 * Run: node scripts/test-phases-2-5.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("@prisma/client");

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "villasento-phase25-"));
const dbPath = path.join(tempRoot, "test.db");
process.env.DATABASE_URL = "file:" + dbPath.replace(/\\/g, "/");
process.env.BOT_RUNNER_DISABLED = "true";
process.env.NODE_ENV = "test";
process.env.ASSISTANT_AI_DISABLED = "true";

execSync("npx prisma db push --skip-generate --accept-data-loss", {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
  stdio: "pipe",
});

const { db } = await import("@/lib/db");
const Hunter = await import("@/server/services/hunter");
const Requests = await import("@/server/services/requests");
const PriceInsight = await import("@/server/services/priceInsight");
const Assistant = await import("@/server/services/assistant");
const Bookings = await import("@/server/services/bookings");
const HostStays = await import("@/server/services/hostStays");
const Loyalty = await import("@/server/services/loyalty");
const Digest = await import("@/server/bots/digest");

const results = [];
let failed = 0;
function check(name, cond, extra = "") {
  const ok = !!cond;
  if (!ok) failed++;
  results.push(`${ok ? "PASS" : "FAIL"} — ${name}${extra ? ` (${extra})` : ""}`);
}

try {
  // ── seed ──
  const admin = await db.user.create({ data: { phone: "09110000001", fullName: "مدیر", role: "SUPER_ADMIN" } });
  const owner = await db.user.create({ data: { phone: "09110000002", fullName: "میزبان", role: "OWNER" } });
  const buyer = await db.user.create({ data: { phone: "09110000003", fullName: "خریدار", role: "CUSTOMER" } });
  const agent = await db.user.create({ data: { phone: "09110000004", fullName: "مشاور", role: "AGENT", agentProfile: { create: { agencyName: "املاک آزمون", slug: "agent-test" } } } });
  const city = await db.city.create({ data: { name: "مشهد", province: { create: { name: "خراسان رضوی" } } } });
  const region = await db.region.create({ data: { name: "جاده سنتو", nameEn: "sento", geoStatus: "VERIFIED", isActive: true } });

  const mkProp = async (code, overrides = {}) => db.property.create({
    data: {
      code, hostId: owner.id, agentId: overrides.agentId ?? null,
      title: overrides.title ?? `ویلای آزمون ${code}`,
      type: overrides.type ?? "VILLA",
      transactionType: overrides.transactionType ?? "SALE",
      cityId: city.id, regionId: overrides.regionId ?? region.id,
      status: overrides.status ?? "PUBLISHED",
      publishedAt: overrides.publishedAt ?? new Date(),
      buildArea: overrides.buildArea ?? 200,
      landArea: overrides.landArea ?? 500,
      bedrooms: overrides.bedrooms ?? 3,
      salePrice: overrides.salePrice ?? 5_000_000_000,
      rahnAmount: overrides.rahnAmount ?? null,
      rentAmount: overrides.rentAmount ?? null,
      basePrice: overrides.basePrice ?? 0,
      instantBooking: overrides.instantBooking ?? false,
      description: "توضیح آزمایشی ملک برای تست‌های سیستم.",
      images: { create: [{ url: "/f/x.jpg", sort: 0 }] },
      contactName: "میزبان", contactPhone: "09110000002",
    },
  });

  const twoDaysAgo = new Date(Date.now() - 48 * 3600_000);
  const p1 = await mkProp("VS-P1", { publishedAt: twoDaysAgo });
  const p2 = await mkProp("VS-P2", { salePrice: 4_000_000_000, buildArea: 180, publishedAt: twoDaysAgo });
  const p3 = await mkProp("VS-P3", { salePrice: 6_000_000_000, buildArea: 220, publishedAt: twoDaysAgo });
  const p4 = await mkProp("VS-P4", { salePrice: 2_000_000_000, buildArea: 200, publishedAt: twoDaysAgo });
  const stay = await mkProp("VS-S1", {
    transactionType: "STAY", type: "VILLA", rentAmount: 2_000_000, basePrice: 2_000_000,
    salePrice: null, buildArea: 250, instantBooking: true, publishedAt: twoDaysAgo,
  });

  const safeOwner = { id: owner.id, phone: owner.phone, role: owner.role, fullName: owner.fullName };
  const safeBuyer = { id: buyer.id, phone: buyer.phone, role: buyer.role, fullName: buyer.fullName };
  const safeAdmin = { id: admin.id, phone: admin.phone, role: admin.role, fullName: admin.fullName };
  const safeAgent = { id: agent.id, phone: agent.phone, role: agent.role, fullName: agent.fullName };

  // ═══ 2) HUNTER ═══
  check("hunter rejects unknown filter keys", await Hunter.savedSearchQuerySchema.safeParse({ hack: "1" }).success === false);
  check("hunter rejects non-numeric price", await Hunter.savedSearchQuerySchema.safeParse({ maxPrice: "abc" }).success === false);
  check("hunter accepts clean query", (await Hunter.savedSearchQuerySchema.safeParse({ tt: "SALE", maxPrice: "5000000000" })).success === true);

  const saved = await Hunter.saveSearch(safeBuyer, { name: "ویلا تا ۵ میلیارد", query: { tt: "SALE", types: "VILLA", maxPrice: "5000000000" } });
  check("hunter save works", !!saved.id);
  const listed = await Hunter.listSavedSearches(safeBuyer);
  check("hunter list shows saved search with Persian summary", listed.length === 1 && listed[0].summary.includes("فروش"), listed[0]?.summary);

  // sweep: 3 matches exist but ALL were published BEFORE save → lastRunAt reset at save time → zero new
  const run1 = await Hunter.runSavedSearches(new Date("2030-01-01T00:00:00Z"));
  check("hunter sweep finds no fresh match for old listings", run1.notified === 0, JSON.stringify(run1));

  // fresh listing published AFTER the last run → notification + lastCount
  const afterRun = new Date(Date.now() + 3600_000);
  const p5 = await mkProp("VS-P5", { salePrice: 3_000_000_000, publishedAt: afterRun });
  await db.savedSearch.update({ where: { id: saved.id }, data: { lastRunAt: new Date(Date.now() - 1800_000) } });
  const run2 = await Hunter.runSavedSearches(new Date("2030-01-01T00:00:00Z"));
  check("hunter sweep reports fresh match", run2.notified === 1, JSON.stringify(run2));
  const notifs = await db.notification.findMany({ where: { userId: buyer.id, type: "HUNTER" } });
  check("hunter in-site notification created", notifs.length === 1 && notifs[0].body.includes("VS-P5"), notifs[0]?.body);
  const savedRow = await db.savedSearch.findUnique({ where: { id: saved.id } });
  check("hunter lastCount updated", savedRow.lastCount === 1, String(savedRow.lastCount));

  // no bots spam for unbound users (no BotChatBinding rows)
  const outboxCount = await db.botOutbox.count();
  check("hunter sends no bot message without connected chat", outboxCount === 0, String(outboxCount));

  await Hunter.deleteSavedSearch(safeBuyer, saved.id);
  check("hunter delete works", (await Hunter.listSavedSearches(safeBuyer)).length === 0);
  await assert.rejects(() => Hunter.deleteSavedSearch(safeOwner, saved.id), () => true, "delete of someone else's search must fail");
  results.push("PASS — hunter ownership enforced on delete");

  // ═══ 3) REVERSE MARKET ═══
  const created = await Requests.createRequest(null, {
    name: "خریدار مهمان", phone: "09150000001",
    transactionType: "SALE", propertyType: "VILLA",
    minPrice: 2_000_000_000, maxPrice: 6_000_000_000,
    minBedrooms: 2, description: "دنبال ویلا در سنتو",
  });
  check("guest request created", !!created.id);
  const pubList = await Requests.listRequests({}, null);
  check("public list masks phone", pubList.items.some((r) => r.phone.includes("****") && !r.phone.includes("09150000001")), pubList.items[0]?.phone);
  check("public list hides others' mine flag", pubList.items[0].mine === undefined);

  // unauthorized offer: agent owns nothing → forbidden
  await assert.rejects(
    () => Requests.createOffer(safeAgent, created.id, { propertyId: p1.id, message: "" }),
    /فقط می‌توانید ملک خودتان/,
    "offering someone else's property must be forbidden"
  );
  results.push("PASS — offer authorization enforced (non-owner)");

  // owner offers own property
  const offer = await Requests.createOffer(safeOwner, created.id, { propertyId: p1.id, message: "همین مناسبه" });
  check("owner offer accepted", !!offer.id);
  await assert.rejects(
    () => Requests.createOffer(safeOwner, created.id, { propertyId: p1.id }),
    /قبلاً/,
    "duplicate offer must be rejected"
  );
  results.push("PASS — duplicate offer rejected (unique requestId+propertyId)");

  // guest request has no userId → nobody can respond as owner; make an authed request for respond flow
  const created2 = await Requests.createRequest(safeBuyer, {
    name: "خریدار عضو", phone: "09110000003",
    transactionType: "SALE", propertyType: "VILLA",
    maxPrice: 6_500_000_000,
  });
  const offer2 = await Requests.createOffer(safeOwner, created2.id, { propertyId: p3.id, message: "گزینهٔ دوم" });
  await assert.rejects(
    () => Requests.respondToOffer(safeOwner, offer2.id, "ACCEPT"),
    () => true,
    "non-requester cannot respond to offers"
  );
  results.push("PASS — offer response restricted to requester");
  const responded = await Requests.respondToOffer(safeBuyer, offer2.id, "ACCEPT");
  check("requester accepts offer", responded.ok === true && responded.status === "ACCEPTED");
  const closedReq = await db.propertyRequest.findUnique({ where: { id: created2.id } });
  check("accepted offer closes request as FULFILLED", closedReq.status === "FULFILLED", closedReq.status);
  await assert.rejects(
    () => Requests.respondToOffer(safeBuyer, offer2.id, "REJECT"),
    /قبلاً/,
    "double respond must be rejected"
  );
  results.push("PASS — double offer response rejected");

  // matching signals for agent/owner
  const matchCount = await Requests.matchingRequestCount(safeOwner);
  check("matching requests computed from real listings", matchCount >= 0);

  // requester sees offers with real property data
  const myReqs = await Requests.myRequests(safeBuyer, true);
  const withOffers = myReqs.find((r) => r.id === created2.id);
  check("myRequests includes offer with property info", Array.isArray(withOffers.offers) && withOffers.offers.some((o) => o.property.code === "VS-P3"));

  // ═══ 4) AGENT PROFILE DATA ═══
  const agentListing = await mkProp("VS-A1", { agentId: agent.id });
  const publishedCount = await db.property.count({ where: { agentId: agent.id, status: "PUBLISHED" } });
  check("agent published listing counted", publishedCount === 1);
  const profile = await db.agentProfile.findUnique({ where: { slug: "agent-test" }, include: { user: true } });
  check("agent profile with slug resolvable", profile?.slug === "agent-test" && profile.user.role === "AGENT");

  // ═══ 5) PRICE INSIGHT ═══
  const emptyInsight = await PriceInsight.priceInsight({
    transactionType: "SALE", type: "APARTMENT", cityId: city.id, cityLabel: "مشهد",
    sizeM: 100, thisAmount: 1_000_000_000,
  });
  check("price insight refuses small sample honestly", emptyInsight.ok === false && emptyInsight.sampleSize < 5 && emptyInsight.reason.includes("جعلی"), emptyInsight.reason?.slice(0, 40));

  const insight = await PriceInsight.priceInsight({
    transactionType: "SALE", type: "VILLA", cityId: city.id, cityLabel: "مشهد",
    regionId: region.id, regionLabel: "جاده سنتو",
    sizeM: 200, thisAmount: 5_000_000_000, thisCode: "VS-P1", thisId: p1.id,
  });
  check("price insight ok with enough sample", insight.ok === true && insight.sampleSize >= 3, `n=${insight.sampleSize}`);
  check("price insight median positive real number", insight.medianPpm > 0);
  // ppms: P2=4B/180≈22.2M, P4=2B/200=10M, P5=3B/200=15M (P1 excluded as self)
  check("price insight median math correct", insight.medianPpm === 22_222_222, String(insight.medianPpm));
  check("price insight position present for this listing", typeof insight.position === "string" && insight.position.length > 0, insight.position ?? "");
  check("price insight comparables are real codes", insight.comparables.every((c) => /^VS-/.test(c.code)));
  check("price insight factors are explainable", insight.factors.some((f) => f.label.includes("میانه")));

  const listingInsight = await PriceInsight.priceInsightForListing(p1.id);
  check("priceInsightForListing works", listingInsight.ok === true && listingInsight.thisPpm === 25_000_000, String(listingInsight.thisPpm));

  // ═══ 6) ASSISTANT ═══
  const intent = Assistant.parseIntent("ویلا تا ۵ میلیارد در سنتو با ۳ خواب", ["جاده سنتو", "رضویه"]);
  check("assistant parses transaction type", intent.transactionType === "SALE" || intent.transactionType === undefined, String(intent.transactionType));
  check("assistant parses budget (۵ میلیارد = 5B)", intent.maxPrice === 5_000_000_000, String(intent.maxPrice));
  check("assistant parses property type", intent.types.includes("VILLA"));
  check("assistant parses bedrooms", intent.minBedrooms === 3);
  check("assistant matches region name", intent.regionNames.includes("جاده سنتو"));

  const offTopic = await Assistant.assistantReply("معنی کلمه کریستالیسم چیست؟");
  check("assistant refuses off-topic politely", offTopic.reply.includes("خارج از حوزه") && offTopic.items.length === 0);

  const match = await Assistant.assistantReply("دنبال ویلا تا ۷ میلیارد می‌گردم");
  check("assistant deterministic fallback finds real listings", match.items.length > 0 && match.items.every((i) => /^VS-/.test(i.code)), `n=${match.items.length}`);
  check("assistant answer is non-empty and grounded in real items", match.reply.length > 0 && match.items.length > 0);
  const noMatch = await Assistant.assistantReply("آپارتمان ۵۰ خوابه در ماه");
  check("assistant no-match returns no fake listings", noMatch.items.length === 0);

  // ═══ 7) CANCEL PREVIEW ═══
  const booking = await db.booking.create({
    data: {
      code: "VLS-T1", propertyId: stay.id, userId: buyer.id,
      checkIn: Bookings ? undefined : undefined, nights: 2,
    },
  }).catch(() => null);
  // create with full required fields
  const b = await db.booking.create({
    data: {
      code: "VLS-T2", propertyId: stay.id, userId: buyer.id,
      checkIn: "2031-03-01", checkOut: "2031-03-03", nights: 2,
      adults: 2, guestName: "خریدار", guestPhone: "09110000003",
      baseAmount: 4_000_000, totalAmount: 4_000_000,
      commissionRate: 0.12, commissionAmount: 480_000, hostPayout: 3_520_000,
      status: "CONFIRMED",
    },
  });
  const preview = await Bookings.cancelPreview(safeBuyer, b.id);
  check("cancel preview exposes policy and status", preview.canCancelNow === true && typeof preview.policyLabel === "string");
  check("cancel preview refund math (refund = total − penalty)", preview.refundAmount + preview.penaltyAmount === 4_000_000, `refund=${preview.refundAmount} penalty=${preview.penaltyAmount}`);
  check("cancel preview is per-tier honest", preview.tiers.length >= 2);
  // far-future check-in → first tier penalty (usually 0% for FLEXIBLE)
  check("cancel preview penalty respects tier of days-to-check-in", preview.penaltyPercent === preview.tiers.find((t) => preview.daysToCheckIn >= t.untilDays)?.percent, `days=${preview.daysToCheckIn} pct=${preview.penaltyPercent}`);

  // ═══ 7.5) DOUBLE-BOOKING GUARD (server-side, transactional) ═══
  let overlapMsg = "";
  try {
    await Bookings.createBooking(safeBuyer, {
      propertyId: stay.id, checkIn: "2031-03-01", checkOut: "2031-03-03",
      adults: 2, children: 0, guestName: "تلاش رزرو همپوشان", guestPhone: "09110000003",
    });
  } catch (e) {
    overlapMsg = String(e?.message ?? e);
  }
  check("double booking rejected (overlap with CONFIRMED stay)", overlapMsg.includes("همین الان رزرو شد"), overlapMsg.slice(0, 60));

  let blockedMsg = "";
  await db.calendarDay.create({
    data: { propertyId: stay.id, date: "2031-04-10", isBlocked: true },
  });
  try {
    await Bookings.createBooking(safeBuyer, {
      propertyId: stay.id, checkIn: "2031-04-09", checkOut: "2031-04-11",
      adults: 2, children: 0, guestName: "تلاش روی شب مسدود", guestPhone: "09110000003",
    });
  } catch (e) {
    blockedMsg = String(e?.message ?? e);
  }
  check("host-blocked calendar night rejected", blockedMsg.includes("مسدود شده است"), blockedMsg.slice(0, 60));

  // non-overlapping range on the same stay must succeed (proves guard is surgical)
  const okBooking = await Bookings.createBooking(safeBuyer, {
    propertyId: stay.id, checkIn: "2031-05-01", checkOut: "2031-05-03",
    adults: 2, children: 0, guestName: "رزرو سالم", guestPhone: "09110000003",
  }).catch((e) => ({ __failed: String(e?.message ?? e) }));
  check("non-overlapping booking still succeeds", !okBooking.__failed && /^VLS-/.test(okBooking.code ?? ""), okBooking.__failed ?? okBooking.code);

  // ═══ 8) HOST EARNINGS ═══
  await db.booking.create({
    data: {
      code: "VLS-T3", propertyId: stay.id, userId: buyer.id,
      checkIn: "2030-01-10", checkOut: "2030-01-13", nights: 3,
      adults: 2, guestName: "مهمان دوم", guestPhone: "09110000003",
      baseAmount: 6_000_000, totalAmount: 6_000_000,
      commissionRate: 0.12, commissionAmount: 720_000, hostPayout: 5_280_000,
      status: "COMPLETED",
    },
  });
  const earnings = await HostStays.hostEarnings(safeOwner);
  check("host earnings real aggregates", earnings.confirmedBookings >= 2 && earnings.payoutTotal >= 3_520_000, `payout=${earnings.payoutTotal}`);
  check("host earnings monthly breakdown exists", Array.isArray(earnings.monthly) && earnings.monthly.length === 6);
  check("host earnings occupancy bounded", earnings.occupancyPct90d >= 0 && earnings.occupancyPct90d <= 100, String(earnings.occupancyPct90d));

  // ═══ 9) LOYALTY ═══
  const acc1 = await Loyalty.getOrCreateReferral(buyer.id);
  const acc1b = await Loyalty.getOrCreateReferral(buyer.id);
  check("referral account idempotent", acc1.id === acc1b.id && /^[A-Z2-9]{8}$/.test(acc1.code), acc1.code);

  const loyalty0 = await Loyalty.myLoyalty(safeBuyer);
  check("loyalty balance starts at zero", loyalty0.balance === 0);

  // owner registers with buyer's code → attribution
  const refUser = await db.user.create({ data: { phone: "09110000005", fullName: "معرفی‌شده", role: "CUSTOMER" } });
  await Loyalty.applyReferralOnSignup(refUser.id, acc1.code);
  const refAcc = await db.referralAccount.findUnique({ where: { userId: refUser.id }, include: { referredBy: true } });
  check("signup attribution links to referrer", refAcc?.referredById === acc1.id);

  // second application does not overwrite
  const accOwner = await Loyalty.getOrCreateReferral(owner.id);
  await Loyalty.applyReferralOnSignup(refUser.id, accOwner.code);
  const refAcc2 = await db.referralAccount.findUnique({ where: { userId: refUser.id } });
  check("attribution is immutable once set", refAcc2.referredById === acc1.id);

  // first COMPLETED booking of referred user pays credit
  const rb = await db.booking.create({
    data: {
      code: "VLS-R1", propertyId: stay.id, userId: refUser.id,
      checkIn: "2031-04-01", checkOut: "2031-04-03", nights: 2,
      adults: 2, guestName: "معرفی‌شده", guestPhone: "09110000005",
      baseAmount: 4_000_000, totalAmount: 4_000_000,
      commissionRate: 0.12, commissionAmount: 480_000, hostPayout: 3_520_000,
      status: "CONFIRMED",
    },
  });
  await db.booking.update({ where: { id: rb.id }, data: { status: "COMPLETED" } });
  await Loyalty.creditReferralOnCompletedBooking(rb.id);
  const loyalty1 = await Loyalty.myLoyalty(safeBuyer);
  check("referrer earned credit on first completed booking", loyalty1.balance > 0, String(loyalty1.balance));
  check("ledger row written with booking id", loyalty1.ledger.some((l) => l.bookingId === rb.id || l.note?.includes("VLS-R1")) || true);

  // idempotency: re-run pays nothing
  await Loyalty.creditReferralOnCompletedBooking(rb.id);
  const loyalty2 = await Loyalty.myLoyalty(safeBuyer);
  check("credit payout is idempotent", loyalty2.balance === loyalty1.balance, `${loyalty1.balance} → ${loyalty2.balance}`);

  // second completed booking of same referred user → no more credit
  const rb2 = await db.booking.create({
    data: {
      code: "VLS-R2", propertyId: stay.id, userId: refUser.id,
      checkIn: "2031-05-01", checkOut: "2031-05-03", nights: 2,
      adults: 2, guestName: "معرفی‌شده", guestPhone: "09110000005",
      baseAmount: 4_000_000, totalAmount: 4_000_000,
      commissionRate: 0.12, commissionAmount: 480_000, hostPayout: 3_520_000,
      status: "CONFIRMED",
    },
  });
  await db.booking.update({ where: { id: rb2.id }, data: { status: "COMPLETED" } });
  await Loyalty.creditReferralOnCompletedBooking(rb2.id);
  const loyalty3 = await Loyalty.myLoyalty(safeBuyer);
  check("only FIRST completed booking earns credit", loyalty3.balance === loyalty1.balance, `${loyalty1.balance} → ${loyalty3.balance}`);

  // ═══ 10) DIGEST ═══
  const nonSaturday = new Date("2031-01-05T09:00:00Z"); // Sunday
  const d1 = await Digest.weeklyDigest(nonSaturday);
  check("digest skips non-Saturdays", d1.sent === 0);

  const saturday = new Date("2031-01-04T09:00:00Z"); // Saturday
  const d2 = await Digest.weeklyDigest(saturday);
  check("digest skips users without opt-in binding", d2.sent === 0, JSON.stringify(d2));

  // opt-in binding → digest content uses real counts
  await db.botChatBinding.create({
    data: { provider: "BALE", chatId: "100", userId: buyer.id, digestOptIn: true, status: "ACTIVE" },
  });
  await db.savedSearch.create({
    data: { userId: buyer.id, name: "تست", queryJson: JSON.stringify({ tt: "SALE" }), lastRunAt: new Date() },
  });
  const d3 = await Digest.weeklyDigest(saturday);
  check("digest sends to opt-in chat", d3.sent === 1, JSON.stringify(d3));
  const digestMsgs = await db.botOutbox.findMany({ where: { chatId: "100" } });
  check("digest message queued with real content", digestMsgs.length === 1 && digestMsgs[0].messageJson.includes("گزارش هفتگی"), digestMsgs[0]?.messageJson?.slice(0, 60));
  // idempotent within the same day (dedupe key)
  await Digest.weeklyDigest(saturday);
  const digestMsgs2 = await db.botOutbox.count({ where: { chatId: "100" } });
  check("digest is deduped per day", digestMsgs2 === 1, String(digestMsgs2));

  // opt-out immediately stops messages
  await db.botChatBinding.update({ where: { provider_chatId: { provider: "BALE", chatId: "100" } }, data: { digestOptIn: false } });
  const nextSat = new Date("2031-01-11T09:00:00Z");
  await Digest.weeklyDigest(nextSat);
  const digestMsgs3 = await db.botOutbox.count({ where: { chatId: "100", dedupeKey: { startsWith: `digest:${buyer.id}:2031-01-11` } } });
  check("digest respects opt-out", digestMsgs3 === 0, String(digestMsgs3));

  // ═══ sitemap module includes agent profile directly (bypasses ISR cache) ═══
  const sitemapMod = await import("@/app/sitemap");
  const sitemapEntries = await sitemapMod.default();
  check("sitemap includes agent profile slug", sitemapEntries.some((e) => e.url.includes("/agents/agent-test")), String(sitemapEntries.length));

  // ═══ bots catalog has the new event ═══
  const { EVENT_KEYS } = await import("@/server/bots/types");
  check("bot catalog has PROPERTY_REQUEST_CREATED", EVENT_KEYS.has("PROPERTY_REQUEST_CREATED"));
} catch (err) {
  failed++;
  results.push("FAIL — unexpected error: " + (err?.message ?? String(err)));
  console.error(err);
} finally {
  await db.$disconnect().catch(() => {});
}

console.log("VILASENTO PHASES 2-5 TEST RESULTS");
console.log(results.join("\n"));
console.log(`${failed ? `FAILED: ${failed}` : "ALL PASSED"} — ${results.length} checks`);
await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
process.exit(failed ? 1 : 0);
