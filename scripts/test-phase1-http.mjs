"use strict";
/**
 * VillaSento — Phase 1 HTTP smoke test against the REAL built server.
 * (Admin/owner sessions are forged locally with the same AUTH_SECRET the
 * server loads — the secret itself is never printed or transmitted.)
 *
 * Run: node scripts/test-phase1-http.mjs  (starts server on :3225 itself)
 */
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execSync, spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("@prisma/client");
const PORT = 3225;
const BASE = `http://127.0.0.1:${PORT}`;

// read AUTH_SECRET / SESSION_COOKIE_NAME from the project .env (never printed).
// Parsing mirrors production-bootstrap parseEnvValue: strip quotes, ignore comments.
function parseEnvValue(raw) {
  let value = raw.trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  return value.replace(/\s+#.*$/, "").trim();
}
const envMap = {};
for (const line of (await fs.readFile(".env", "utf8")).split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) envMap[m[1]] = parseEnvValue(m[2]);
}
const authSecret = envMap.AUTH_SECRET;
if (!authSecret) { console.error("AUTH_SECRET missing in .env — cannot run"); process.exit(1); }
const cookieName = envMap.SESSION_COOKIE_NAME || "villasento_session";

// temp DB so this test never touches the real dev data
const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "villasento-http1-"));
const dbPath = path.join(tempRoot, "http.db");
const DATABASE_URL = "file:" + dbPath.replace(/\\/g, "/");
execSync("npx prisma db push --skip-generate --accept-data-loss", { cwd: process.cwd(), env: { ...process.env, DATABASE_URL }, stdio: "pipe" });

const db = new PrismaClient({ datasourceUrl: DATABASE_URL });
const sign = (body) => crypto.createHmac("sha256", authSecret).update(body).digest("base64url");
function cookieFor(uid, role) {
  const payload = { uid, role, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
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
  return res;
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
    const t = setTimeout(() => reject(new Error("server boot timeout:\n" + serverLog.slice(-800))), 30000);
    const poll = setInterval(async () => {
      try { const r = await fetch(BASE + "/robots.txt"); if (r.ok) { clearInterval(poll); clearTimeout(t); resolve(); } } catch { /* wait */ }
    }, 500);
  });

  // ── seed ──
  const admin = await db.user.create({ data: { phone: "09120000001", fullName: "مدیر", role: "SUPER_ADMIN" } });
  const owner = await db.user.create({ data: { phone: "09120000002", fullName: "مالک", role: "OWNER" } });
  const city = await db.city.create({ data: { name: "مشهد", province: { create: { name: "خراسان" } } } });
  const prop = await db.property.create({
    data: {
      code: "VS-H1", hostId: owner.id, title: "باغ‌ویلای آزمون HTTP", type: "GARDEN_VILLA",
      transactionType: "SALE", cityId: city.id, landArea: 600, salePrice: 5_000_000_000,
      status: "PUBLISHED", publishedAt: new Date(), slug: "test-http-villa-vs-h1",
      description: "توضیح آزمایشی کامل برای تست HTTP که طول کافی دارد تا مشکلی پیش نیاید و بررسی متن انجام شود.",
      contactPhone: "09120000002",
    },
  });

  const adminCookie = { value: cookieName, token: cookieFor(admin.id, admin.role) };
  const ownerCookie = { value: cookieName, token: cookieFor(owner.id, owner.role) };

  // ── 1) owner requests verification via API ──
  const r1 = await api(`/api/properties/${prop.id}/verification`, { method: "POST", body: JSON.stringify({ kind: "OWNER_IDENTITY" }) }, ownerCookie);
  const j1 = await r1.json();
  check("POST verification (owner) → 200 ok", r1.status === 200 && j1?.ok === true, `status=${r1.status}`);

  // ── 2) admin lists pending ──
  const r2 = await api("/api/admin/verifications?status=PENDING", {}, adminCookie);
  const j2 = await r2.json();
  const row = (j2?.items ?? []).find((x) => x.property?.id === prop.id);
  check("GET admin verifications shows request", r2.status === 200 && !!row, `status=${r2.status}`);

  // ── 3) permission gate: owner on admin API ──
  const r3 = await api("/api/admin/verifications", {}, ownerCookie);
  check("GET admin verifications with owner session → 403", r3.status === 403, `status=${r3.status}`);

  // ── 4) admin verifies ──
  const r4 = await api("/api/admin/verifications", { method: "POST", body: JSON.stringify({ action: "verify", id: row.id, reason: "بررسی شد" }) }, adminCookie);
  const j4 = await r4.json();
  check("POST verify action → ok", r4.status === 200 && j4?.status === "VERIFIED", `status=${r4.status}`);

  // ── 5) public property page exposes trust badges ──
  const r5 = await api(`/api/properties/${prop.id}`);
  const j5 = await r5.json();
  const badge = (j5?.trust ?? []).find((t) => t.kind === "OWNER_IDENTITY");
  check("property API returns trust badge", r5.status === 200 && badge?.verified === true, `status=${r5.status}`);

  // ── 6) risk signals endpoint ──
  const r6 = await api("/api/admin/signals", {}, adminCookie);
  const j6 = await r6.json();
  check("GET admin signals → ok with scanned count", r6.status === 200 && typeof j6?.scanned === "number", `status=${r6.status}`);

  // ── 7) contact click tracking ──
  const r7 = await api("/api/track", { method: "POST", body: JSON.stringify({ propertyId: prop.id, kind: "CONTACT" }) }, ownerCookie);
  const j7 = await r7.json();
  check("POST /api/track kind=CONTACT counted", r7.status === 200 && j7?.counted === true);

  // ── 8) CSV export (owner) ──
  const r8 = await api("/api/me/listings/export", {}, ownerCookie);
  const buf = new Uint8Array(await r8.arrayBuffer());
  const text = new TextDecoder().decode(buf);
  check(
    "GET /api/me/listings/export → CSV with BOM",
    r8.status === 200 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF && text.includes("کلیک تماس"),
    `status=${r8.status} firstBytes=${[buf[0], buf[1], buf[2]]}`
  );

  // ── 9) admin dashboard overview includes new KPIs ──
  const r9 = await api("/api/admin/overview", {}, adminCookie);
  const j9 = await r9.json();
  check("overview has contactClicksTotal", r9.status === 200 && typeof j9?.kpis?.contactClicksTotal === "number");
} catch (err) {
  failed++;
  results.push("FAIL — unexpected error: " + (err?.message ?? String(err)));
  console.error(serverLog.slice(-1200));
} finally {
  server.kill("SIGKILL");
  await db.$disconnect().catch(() => {});
}

console.log("VILASENTO PHASE-1 HTTP SMOKE RESULTS");
console.log(results.join("\n"));
console.log(`${failed ? `FAILED: ${failed}` : "ALL PASSED"} — ${results.length} checks`);
await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
process.exit(failed ? 1 : 0);
