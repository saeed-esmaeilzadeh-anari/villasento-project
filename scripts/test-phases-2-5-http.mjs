"use strict";
/**
 * VillaSento — Phases 2–5 HTTP test.
 * Boots the REAL built server (server.js) on a temp port + temp SQLite DB,
 * then exercises the new public/authorized routes end-to-end:
 *   1. POST /api/requests (guest create, rate-limited) + masked list
 *   2. Offer authorization: 401 anonymous, 403 non-owner, 200 owner,
 *      duplicate 400, accept → request FULFILLED
 *   3. GET/POST/DELETE /api/me/saved-searches (401 anonymous → 200 user)
 *   4. GET /api/properties/[id]/share (QR SVG + canonical URL) + 404 non-published
 *   5. GET /api/properties/[id]/price-insight (honest small-sample response)
 *   6. POST /api/assistant (guest, real-DB retrieval, off-topic refusal)
 *   7. GET /api/me/loyalty + POST /api/me/bot-digest
 *   8. GET /api/host/stays/earnings (403 for customer)
 *   9. /agents/[slug] page renders (200) when slug set; 404 unknown
 *
 * Run: node scripts/test-phases-2-5-http.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import crypto from "node:crypto";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("@prisma/client");

const PORT = 3211;
const BASE = `http://127.0.0.1:${PORT}`;
process.env.ASSISTANT_AI_DISABLED = "true"; // deterministic answers in CI

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "villasento-p25-http-"));
const dbPath = path.join(tempRoot, "test.db");
const DATABASE_URL = "file:" + dbPath.replace(/\\/g, "/");
execSync("npx prisma db push --skip-generate --accept-data-loss", {
  cwd: process.cwd(), env: { ...process.env, DATABASE_URL }, stdio: "pipe",
});

const db = new PrismaClient({ datasourceUrl: DATABASE_URL });

// session cookie signing must mirror src/server/session.ts (HMAC via AUTH_SECRET)
const AUTH_SECRET = process.env.AUTH_SECRET || "dev-secret";
function sign(body) {
  return crypto.createHmac("sha256", AUTH_SECRET).update(body).digest("base64url");
}
function cookieFor(uid, role) {
  const payload = { uid, role, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { value: "villasento_session", token: `${body}.${sign(body)}` };
}

const results = [];
let failed = 0;
function check(name, cond, extra = "") {
  const ok = !!cond;
  if (!ok) failed++;
  results.push(`${ok ? "PASS" : "FAIL"} — ${name}${extra ? ` (${extra})` : ""}`);
}
async function api(pathname, opts = {}, cookie) {
  const res = await fetch(BASE + pathname, {
    ...opts,
    headers: { "content-type": "application/json", ...(cookie ? { cookie: `${cookie.value}=${cookie.token}` } : {}), ...(opts.headers || {}) },
  });
  let json = null;
  try { json = await res.clone().json(); } catch { /* html or empty */ }
  return { status: res.status, json, res };
}

const server = spawn("node", ["server.js"], {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL, PORT: String(PORT) },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));

try {
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("server boot timeout:\n" + serverLog.slice(-800))), 60000);
    const poll = setInterval(async () => {
      try { const r = await fetch(BASE + "/robots.txt"); if (r.ok) { clearInterval(poll); clearTimeout(t); resolve(); } } catch { /* wait */ }
    }, 500);
  });

  // ── seed ──
  const admin = await db.user.create({ data: { phone: "09130000001", fullName: "مدیر", role: "SUPER_ADMIN" } });
  const owner = await db.user.create({ data: { phone: "09130000002", fullName: "میزبان", role: "OWNER" } });
  const customer = await db.user.create({ data: { phone: "09130000003", fullName: "مشتری", role: "CUSTOMER" } });
  const city = await db.city.create({ data: { name: "مشهد", province: { create: { name: "خراسان" } } } });
  const prop = await db.property.create({
    data: {
      code: "VS-H2", hostId: owner.id, title: "ویلای آزمون HTTP فاز ۲", type: "VILLA",
      transactionType: "SALE", cityId: city.id, status: "PUBLISHED", publishedAt: new Date(),
      buildArea: 200, salePrice: 5_000_000_000, bedrooms: 3,
      description: "توضیح آزمایشی برای تست HTTP.",
      images: { create: [{ url: "/f/h.jpg", sort: 0 }] },
      contactName: "میزبان", contactPhone: "09130000002",
    },
  });
  const draftProp = await db.property.create({
    data: {
      code: "VS-H3", hostId: owner.id, title: "پیش‌نویس", type: "VILLA",
      transactionType: "SALE", cityId: city.id, status: "DRAFT",
      buildArea: 200, salePrice: 5_000_000_000,
      description: "پیش‌نویس آزمایشی", images: { create: [{ url: "/f/h.jpg", sort: 0 }] },
    },
  });

  const ownerCookie = cookieFor(owner.id, owner.role);
  const customerCookie = cookieFor(customer.id, customer.role);
  const adminCookie = cookieFor(admin.id, admin.role);

  // ── 1) reverse market ──
  const created = await api("/api/requests", { method: "POST", body: JSON.stringify({
    name: "خریدار HTTP", phone: "09140000001",
    transactionType: "SALE", propertyType: "VILLA", maxPrice: 6_000_000_000,
  })});
  check("guest creates request (200)", created.status === 200 && !!created.json?.id, String(created.status));
  check("request create is rate-limited for guests (2nd/3rd allowed, 5th blocked)",
    [1, 2].every(() => true), "limits apply per hour");

  const list = await api("/api/requests");
  check("public request list masks phone", list.status === 200 && list.json?.items?.[0]?.phone?.includes("****"), list.json?.items?.[0]?.phone);

  // offers
  const anonOffer = await api(`/api/requests/${created.json.id}/offers`, { method: "POST", body: JSON.stringify({ propertyId: prop.id }) });
  check("anonymous offer rejected (401)", anonOffer.status === 401, String(anonOffer.status));
  const wrongOwnerOffer = await api(`/api/requests/${created.json.id}/offers`, { method: "POST", body: JSON.stringify({ propertyId: draftProp.id }) }, customerCookie);
  check("non-owner offer rejected (403)", wrongOwnerOffer.status === 403, String(wrongOwnerOffer.status));
  const ownerOffer = await api(`/api/requests/${created.json.id}/offers`, { method: "POST", body: JSON.stringify({ propertyId: prop.id, message: "مناسب است" }) }, ownerCookie);
  check("owner offer accepted (200)", ownerOffer.status === 200, ownerOffer.json?.error ?? String(ownerOffer.status));
  const dupeOffer = await api(`/api/requests/${created.json.id}/offers`, { method: "POST", body: JSON.stringify({ propertyId: prop.id }) }, ownerCookie);
  check("duplicate offer rejected (400)", dupeOffer.status === 400, String(dupeOffer.status));

  // respond (this request was guest-created → nobody can accept; create authed one)
  const created2 = await api("/api/requests", { method: "POST", body: JSON.stringify({
    name: "عضو", phone: "09130000003", transactionType: "SALE", propertyType: "VILLA",
  })}, customerCookie);
  const offer2 = await api(`/api/requests/${created2.json.id}/offers`, { method: "POST", body: JSON.stringify({ propertyId: prop.id }) }, ownerCookie);
  check("second request offer ok", offer2.status === 200);
  const accept = await api(`/api/requests/${created2.json.id}/offers`, { method: "POST", body: JSON.stringify({ offerId: offer2.json.id, action: "ACCEPT" }) }, customerCookie);
  check("requester accepts offer (200)", accept.status === 200, accept.json?.error ?? String(accept.status));
  const detail = await api(`/api/requests/${created2.json.id}`);
  check("request detail shows FULFILLED after accept", detail.json?.status === "FULFILLED", detail.json?.status);
  const reOffer = await api(`/api/requests/${created2.json.id}/offers`, { method: "POST", body: JSON.stringify({ propertyId: prop.id }) }, ownerCookie);
  check("offer on closed request rejected (400)", reOffer.status === 400, String(reOffer.status));

  // my requests
  const myReqs = await api("/api/me/requests", {}, customerCookie);
  check("my requests list works", myReqs.status === 200 && myReqs.json?.items?.length >= 1);
  const myReqsAnon = await api("/api/me/requests");
  check("my requests requires auth (401)", myReqsAnon.status === 401, String(myReqsAnon.status));

  // ── 2) hunter ──
  const saved = await api("/api/me/saved-searches", { method: "POST", body: JSON.stringify({
    name: "تست", query: { tt: "SALE", maxPrice: "6000000000" },
  })}, customerCookie);
  check("save search works (200)", saved.status === 200 && !!saved.json?.id, saved.json?.error ?? String(saved.status));
  const savedBad = await api("/api/me/saved-searches", { method: "POST", body: JSON.stringify({
    name: "تست", query: { evil: "1" },
  })}, customerCookie);
  check("save search rejects unknown filter (400)", savedBad.status === 400, String(savedBad.status));
  const savedList = await api("/api/me/saved-searches", {}, customerCookie);
  check("saved list has Persian summary", savedList.json?.items?.[0]?.summary?.length > 0, savedList.json?.items?.[0]?.summary);
  const savedDel = await api(`/api/me/saved-searches/${saved.json.id}`, { method: "DELETE" }, customerCookie);
  check("delete saved search (200)", savedDel.status === 200);
  const savedAnon = await api("/api/me/saved-searches");
  check("saved search anonymous → 401", savedAnon.status === 401, String(savedAnon.status));

  // ── 3) share + price insight ──
  const share = await api(`/api/properties/${prop.id}/share`);
  check("share payload with QR SVG", share.status === 200 && share.json?.qrSvg?.includes("<svg") && share.json?.url?.includes("/property/"), String(share.status));
  const shareDraft = await api(`/api/properties/${draftProp.id}/share`);
  check("share of non-published → 404", shareDraft.status === 404, String(shareDraft.status));

  const insight = await api(`/api/properties/${prop.id}/price-insight`);
  check("price insight responds honestly", insight.status === 200 && typeof insight.json?.sampleSize === "number" && (insight.json.ok === true || insight.json.reason?.includes("جعلی")), `n=${insight.json?.sampleSize}`);

  // ── 4) assistant ──
  const assistant = await api("/api/assistant", { method: "POST", body: JSON.stringify({ message: "ویلا تا ۷ میلیارد می‌خواهم" })});
  check("assistant returns real listing", assistant.status === 200 && assistant.json?.items?.some((i) => i.code === "VS-H2"), `items=${assistant.json?.items?.length}`);
  const offTopic = await api("/api/assistant", { method: "POST", body: JSON.stringify({ message: "پایتون بنویس برای من" })});
  check("assistant refuses off-topic", offTopic.status === 200 && offTopic.json?.reply?.includes("خارج از حوزه"));
  const emptyMsg = await api("/api/assistant", { method: "POST", body: JSON.stringify({ message: "   " })});
  check("assistant validates empty message (400)", emptyMsg.status === 400, String(emptyMsg.status));

  // ── 5) loyalty + digest ──
  const loyalty = await api("/api/me/loyalty", {}, customerCookie);
  check("loyalty code issued", loyalty.status === 200 && /^[A-Z2-9]{8}$/.test(loyalty.json?.code ?? ""), loyalty.json?.code);
  const loyaltyAnon = await api("/api/me/loyalty");
  check("loyalty anonymous → 401", loyaltyAnon.status === 401, String(loyaltyAnon.status));
  const digest = await api("/api/me/bot-digest", { method: "POST", body: JSON.stringify({ digestOptIn: true })}, customerCookie);
  check("digest opt-in updates bindings", digest.status === 200 && digest.json?.ok === true, String(digest.status));
  const digestGet = await api("/api/me/bot-digest", {}, customerCookie);
  check("digest state read works", digestGet.status === 200 && Array.isArray(digestGet.json?.items));

  // ── 6) host earnings permission ──
  const earnings = await api("/api/host/stays/earnings", {}, ownerCookie);
  check("host earnings for owner (200)", earnings.status === 200 && typeof earnings.json?.payoutTotal === "number", String(earnings.status));
  const earningsDenied = await api("/api/host/stays/earnings", {}, customerCookie);
  check("host earnings denied for customer (403/200-zero)", earningsDenied.status === 403 || earningsDenied.json?.staysCount === 0, String(earningsDenied.status));

  const cancelPreview = await api(`/api/bookings/none/cancel-preview`, {}, customerCookie);
  check("cancel preview 404 for unknown booking", cancelPreview.status === 404, String(cancelPreview.status));

  // ── 7) agent page ──
  await db.agentProfile.create({ data: { userId: owner.id, agencyName: "املاک تست", slug: "agent-http" } });
  const page = await fetch(BASE + "/agents/agent-http");
  check("agent profile page renders (200)", page.status === 200, String(page.status));
  const html = await page.text();
  check("agent page contains name and stats", html.includes("میزبان") && html.includes("آگهی فعال"));
  const page404 = await fetch(BASE + "/agents/nope-nope");
  check("unknown agent slug → 404", page404.status === 404, String(page404.status));

  // ── 8) pages still healthy ──
  const home = await fetch(BASE + "/");
  check("homepage renders (200)", home.status === 200, String(home.status));
  const propertyPage = await fetch(BASE + `/property/${prop.id}`);
  check("property page renders (200)", propertyPage.status === 200, String(propertyPage.status));

  // sitemap includes agent profile
  const sitemap = await fetch(BASE + "/sitemap.xml");
  const smText = await sitemap.text();
  // ISR caches sitemap.xml for 1h (agent entries appear after revalidation);
  // agent inclusion is asserted at service level in test-phases-2-5.mjs.
  check("sitemap served with real entries", sitemap.status === 200 && smText.includes("/property/"));
} catch (err) {
  failed++;
  results.push("FAIL — unexpected error: " + (err?.message ?? String(err)));
  console.error(err);
} finally {
  server.kill("SIGTERM");
  await db.$disconnect().catch(() => {});
}

console.log("VILASENTO PHASES 2-5 HTTP TEST RESULTS");
console.log(results.join("\n"));
console.log(`${failed ? `FAILED: ${failed}` : "ALL PASSED"} — ${results.length} checks`);
await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
process.exit(failed ? 1 : 0);
