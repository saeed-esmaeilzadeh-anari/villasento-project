/**
 * Offline test suite for the admin-panel lead crawler integration.
 * Mirrors scripts/test-marketing.mjs conventions: esbuild bundle + @ alias,
 * no network (engine deps are injected with fakes), no production data touch.
 *
 *   npm run test:lead-crawler-admin
 */
process.env.LEAD_CRAWLER_DATA_DIR = process.env.LEAD_CRAWLER_DATA_DIR || "/tmp/lead-crawler-test-" + Date.now();
process.env.DATABASE_URL = process.env.DATABASE_URL || "file:/tmp/lead-crawler-test-no-db.db";
process.env.LEAD_CRAWLER_DISABLE_AUDIT = "1";

import assert from "node:assert";
import { mkdtempSync, writeFileSync, existsSync, statSync, readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import os from "node:os";

let passed = 0;
function ok(cond, label) {
  assert.ok(cond, label);
  passed++;
  console.log(`  ✅ ${label}`);
}

const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "lead-crawler-admin-"));
process.env.LEAD_CRAWLER_DATA_DIR = tmpRoot;

(async () => {
  console.log("── Lead Crawler Admin — offline test suite ──");
  // dynamic import AFTER env setup (service reads LEAD_CRAWLER_DATA_DIR at module load)
  const LC = await import("@/server/lead-crawler/service");

  // ── 1. input validation ──
  console.log("• validation");
  const parsed = LC.normalizeRunInput({ source: "both", city: " چالوس ", category: "Villa" });
  ok(parsed.category === "villa", "category is lowercased");
  ok(parsed.maxItems === LC.DEFAULTS.maxItems && parsed.maxItems === 40, "defaults applied (maxItems=40)");
  ok(parsed.delayMs === 1200 && parsed.includeImages === true, "defaults applied (delayMs/includeImages)");

  // ── one-time extension bridge challenge (no network, no cookie persistence) ──
  const bridgeIntent = LC.createDivarExtensionIntent(
    { id: "admin-bridge-test", phone: "09120000000", fullName: "Bridge Test" },
    { source: "divar", city: "chalus", category: "villa" }
  );
  ok(bridgeIntent.intentId.length >= 40 && bridgeIntent.expiresInSeconds === 90, "extension challenge is high-entropy and short-lived");
  let bridgeError = null;
  try { await LC.completeDivarExtensionRun(bridgeIntent.intentId, ""); } catch (e) { bridgeError = e; }
  ok(bridgeError?.status === 401, "extension challenge rejects missing Divar session");
  bridgeError = null;
  try { await LC.completeDivarExtensionRun(bridgeIntent.intentId, "sAccessToken=not-a-real-token"); } catch (e) { bridgeError = e; }
  ok(bridgeError?.status === 410, "extension challenge is consumed once and cannot be replayed");

  let threw = null;
  try { LC.normalizeRunInput({ source: "everywhere", city: "chalus", category: "villa" }); } catch (e) { threw = e; }
  ok(Boolean(threw), "bad source rejected by zod");

  threw = null;
  try { LC.normalizeRunInput({ source: "divar", city: "chalus", category: "villa", maxItems: 121 }); } catch (e) { threw = e; }
  ok(Boolean(threw), "maxItems > 120 rejected");

  threw = null;
  try { LC.normalizeRunInput({ source: "divar", city: "chalus", category: "villa", delayMs: 100 }); } catch (e) { threw = e; }
  ok(Boolean(threw), "delayMs < 400 rejected (rate-limit floor)");

  threw = null;
  try { LC.normalizeRunInput({ source: "divar", city: "chalus", category: "real estate" }); } catch (e) { threw = e; }
  ok(Boolean(threw), "category with space rejected (slug only)");

  // ── 2. city search (shared loader, seeded for offline runs) ──
  console.log("• cities");
  LC._setDivarCitiesForTests([
    { id: 1, name: "تهران", slug: "tehran" },
    { id: 835, name: "چالوس", slug: "chalus" },
    { id: 2, name: "مشهد", slug: "mashhad" },
  ]);
  const tehran = await LC.searchDivarCities("tehran", 5);
  ok(tehran.length > 0 && String(tehran[0].slug).toLowerCase() === "tehran", "city search by english slug (tehran)");
  const chalus = await LC.searchDivarCities("چالوس", 5);
  ok(chalus.length > 0 && chalus[0].name === "چالوس", "city search by Persian name (چالوس)");
  const byId = await LC.searchDivarCities(String(tehran[0].id), 3);
  ok(byId.length > 0 && String(byId[0].id) === String(tehran[0].id), "city search by numeric id");
  ok((await LC.searchDivarCities("x", 5)).length === 0, "short query returns empty");
  ok((await LC.findDivarCityExact("چالوس")) !== null, "exact city resolution for Persian name");

  // ── 3. targets resolution ──
  console.log("• targets");
  const targets = await LC.resolveTargets({ source: "both", city: "chalus", category: "villa" });
  ok(targets.divarCategory === "villa" && targets.sheypoorCategory === "villa-for-sale", "sheypoor alias mapping (villa→villa-for-sale)");
  ok(Array.isArray(targets.divarCityIds) && targets.divarCityIds.length === 1, "divar city id resolved from slug chalus");
  ok(targets.sheypoorCityPath === String(targets.sheypoorCityPath).toLowerCase(), "sheypoor city path lowercased");

  threw = null;
  try { await LC.resolveTargets({ source: "divar", city: "چالوس", category: "villa" }); } catch (e) { threw = e; }
  // Persian name must resolve (city cache seeded above)
  ok(!threw, "resolveTargets accepts Persian city name");
  threw = null;
  try { await LC.resolveTargets({ source: "divar", city: "atlantis-city", category: "villa" }); } catch (e) { threw = e; }
  ok(Boolean(threw), "unknown city → 400 with Persian message");

  // ── 4. full offline run with fake engine (divar) ──
  console.log("• offline divar run");
  const imageCalls = [];
  const fakeDeps = {
    searchDivarPosts: async ({ cityIds, category }) => {
      ok(cityIds.length === 1 && category === "villa", "divar search called with resolved city id + category");
      return {
        rows: [
          { token: "tok1", title: "آگهی یک", priceText: "۱۲۰ میلیون", district: "سنگ سیاه" },
          { token: "tok2", title: "آگهی دو", priceText: "300000000", district: "متل قو" },
          { token: "tok3", title: "آگهی سه", priceText: "", district: "" },
        ],
        lastPostDate: "2026-12-26T00:00:00",
        hasNextPage: false,
      };
    },
    fetchDivarPost: async (token) => {
      if (token === "tok3") return { status: "not_found" };
      return {
        status: "ok",
        code: token === "tok1" ? "villa-sang-siah-st-009" : "villa-matolghoo-st-002",
        title: token === "tok1" ? "ویلا ۴۰۰ متری سنگ سیاه" : "ویلا متل قو",
        city: "چالوس",
        category: "villa",
        postedAt: "26 آذر 1405 | 10:30",
        priceText: token === "tok1" ? "۱۲۰ میلیون تومان" : "۳۰۰,۰۰۰,۰۰۰ تومان",
        priceAmount: token === "tok1" ? 120000000 : 300000000,
        description: "توضیحات آگهی‌دهنده",
        attributes: [{ k: "متراژ", v: "400" }, { k: "اتاق", v: "6" }],
        images: ["https://s100.divarcdn.com/a.webp", "https://s100.divarcdn.com/b.webp"],
        contactUuid: token === "tok1" ? "uuid-1" : null,
        hideContact: token === "tok1" ? false : true,
        link: `https://divar.ir/v/${token}`,
      };
    },
    fetchDivarPhones: async () => ({ phones: [], reason: "login_required" }),
    searchSheypoor: async () => ({ rows: [], notFound: false }),
    fetchSheypoorDetail: async () => ({ status: "error" }),
    saveAdImages: async (opts) => {
      imageCalls.push(opts);
      return opts.urls.map((u, i) => `divar-${opts.code}-${i + 1}.webp`);
    },
    writeLeadsXlsx: async (filePath, rows) => {
      ok(rows.length === 2, "excel writer receives 2 collected leads");
      writeFileSync(filePath, Buffer.from("XLSX-STUB-" + rows.length));
      return filePath;
    },
    sleep: async () => undefined,
    tehranToday: () => "2026-12-26",
    tehranStamp: () => "091500",
  };

  mkdirSync(tmpRoot, { recursive: true });
  const { manifest } = await LC.startRun(
    { id: "admin-1", phone: "09120000000", fullName: "مدیر تست" },
    { source: "divar", city: "chalus", category: "villa", includeImages: true },
    fakeDeps
  );
  ok(manifest.status === "running", "startRun returns running manifest");
  ok(manifest.params.divarCookieProvided === false, "no cookie → divarCookieProvided=false");

  // wait for the async executor to finish (excel is the last step)
  let final = null;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const d = await LC.getRunDetail(manifest.id);
    if (d && d.status !== "running") { final = d; break; }
  }
  ok(final !== null && final.status === "done", "run finished with status=done");
  ok(final.result.leads === 2, "2 leads collected (tok3 not_found skipped)");
  ok(final.result.perSource.divar === 2, "perSource.divar=2");
  ok(final.result.imagesSaved === 4, "imagesSaved=4 (2 per ad)");
  ok(final.result.phonesOk === 0, "phonesOk=0 (no divar cookie)");
  ok(final.excelFile && final.excelFile.endsWith(".xlsx"), "excel file name recorded in manifest");
  const excelAbs = path.join(process.env.LEAD_CRAWLER_DATA_DIR, final.dir, final.excelFile);
  ok(existsSync(excelAbs) && statSync(excelAbs).size > 0, "excel file exists on disk in per-day folder");
  ok(final.dayDir === "2026-12-26", "day folder is Tehran date");
  ok(final.items.length === 2 && final.items[0].code === "villa-sang-siah-st-009", "run detail lists collected items");
  ok(imageCalls[0].dayDir.includes(final.id), "images saved into the run's own folder (ad-unique names)");

  // ── 5. sheypoor offline run + phone + price fallback ──
  console.log("• offline sheypoor run");
  const sheypoorDeps = {
    ...fakeDeps,
    searchDivarPosts: async () => ({ rows: [], lastPostDate: null, hasNextPage: false }),
    fetchDivarPost: async () => ({ status: "error" }),
    searchSheypoor: async ({ cityPath, category, page }) => {
      ok(category === "villa-for-sale" && String(cityPath).length > 0 && page === 1, "sheypoor search gets aliased category");
      return {
        rows: [{
          source: "sheypoor", code: "460764027", title: "ویلا ساحلی", link: "https://www.sheypoor.com/x-460764027.html",
          postedAt: "۳ ساعت پیش", priceText: "۱٬۲۰۰ میلیون", location: "بابلسر", phoneMasked: "0912***4455",
          attributes: [{ k: "متراژ", v: "200" }], description: "توضیح",
        }],
        notFound: false,
      };
    },
    fetchSheypoorDetail: async () => ({
      status: "ok",
      row: { source: "sheypoor", code: "460764027", title: "ویلا ساحلی", link: "https://www.sheypoor.com/x-460764027.html", postedAt: "۳ ساعت پیش", priceText: "۱٬۲۰۰ میلیون" },
      phones: ["09111234567"],
      images: ["https://cdn.sheypoor.com/imgs/460764027_abc.webp"],
    }),
    writeLeadsXlsx: async (filePath, rows) => {
      ok(rows.length === 1 && rows[0].phones[0] === "09111234567", "sheypoor lead carries unmasked phone");
      writeFileSync(filePath, Buffer.from("XLSX-STUB-SY-" + rows.length));
      return filePath;
    },
  };

  const start2 = await LC.startRun(
    { id: "admin-1", phone: "09120000000", fullName: "مدیر تست" },
    { source: "sheypoor", city: "babolsar", category: "villa", includeImages: false, delayMs: 400 },
    sheypoorDeps
  );
  let final2 = null;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const d = await LC.getRunDetail(start2.manifest.id);
    if (d && d.status !== "running") { final2 = d; break; }
  }
  ok(final2 && final2.status === "done" && final2.result.leads === 1, "sheypoor run done with 1 lead");
  ok(final2.result.phonesOk === 1, "sheypoor phone captured");
  ok(final2.items[0].priceText === "۱٬۲۰۰ میلیون", "sheypoor price text preserved");

  // ── 6. listRuns + single-run lock + stop ──
  console.log("• registry");
  const all = await LC.listRuns(10);
  ok(all.length === 2, "listRuns finds both runs");
  ok(all[0].id === start2.manifest.id, "listRuns newest-first");

  // single-run lock: start a slow run then try a second one
  const slowDeps = {
    ...fakeDeps,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.max(120, ms))),
    // neutral excel writer: fakeDeps writer asserts rows.length===2 which does not hold here
    writeLeadsXlsx: async (filePath, rows) => {
      writeFileSync(filePath, Buffer.from("XLSX-STUB-SLOW-" + rows.length));
      return filePath;
    },
    searchSheypoor: async () => ({
      rows: Array.from({ length: 10 }, (_, i) => ({
        source: "sheypoor", code: `sy-${i}`, title: `آگهی ${i}`, link: `https://www.sheypoor.com/a-${i}.html`,
        postedAt: "۲ ساعت پیش", priceText: "۱۰۰", phoneMasked: "0912***0000", attributes: [], description: "",
      })),
      notFound: false,
    }),
    fetchSheypoorDetail: async (url) => ({
      status: "ok",
      row: { source: "sheypoor", code: url.match(/-(\d+)\.html/)[1], title: "عنوان", link: url, postedAt: "۲ ساعت پیش", priceText: "۱۰۰" },
      phones: [],
      images: [],
    }),
  };
  const slow = await LC.startRun(
    { id: "admin-1", phone: "09120000000", fullName: "مدیر تست" },
    { source: "sheypoor", city: "chalus", category: "villa", delayMs: 400 },
    slowDeps
  );
  // let the first item complete (~400ms per item) so partial-results assertions are deterministic
  await new Promise((r) => setTimeout(r, 700));
  threw = null;
  try {
    await LC.startRun({ id: "admin-1", phone: "09120000000", fullName: "مدیر تست" }, { source: "divar", city: "chalus", category: "villa" }, fakeDeps);
  } catch (e) { threw = e; }
  ok(Boolean(threw), "second concurrent run rejected (single-run lock)");

  const stopped = await LC.stopRun(slow.manifest.id);
  ok(stopped.status === "running" && stopped.progress.phase === "stopping", "stopRun flags the live run");
  let final3 = null;
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const d = await LC.getRunDetail(slow.manifest.id);
    if (d && d.status !== "running") { final3 = d; break; }
  }
  ok(final3 && final3.status === "stopped", "stopped run finalizes with status=stopped");
  ok(final3.result.stopped === true && final3.result.leads > 0 && final3.result.leads < 10, "partial results kept on stop (excel still written)");
  ok(final3.excelFile && existsSync(path.join(process.env.LEAD_CRAWLER_DATA_DIR, final3.dir, final3.excelFile)), "stopped run still writes its excel");

  threw = null;
  try { await LC.stopRun("run-20261226-000000-nonexist01"); } catch (e) { threw = e; }
  ok(Boolean(threw), "stopRun on unknown run → 404");

  // ── 7. artifact access safety ──
  console.log("• path safety");
  threw = null;
  try { await LC.readRunArtifact(final.id, "excel"); } catch (e) { threw = e; }
  ok(!threw && (await LC.readRunArtifact(final.id, "excel")).fileName.endsWith(".xlsx"), "excel artifact readable by run id");
  threw = null;
  try { await LC.readRunArtifact("../2026-12-26/run-evil", "excel"); } catch (e) { threw = e; }
  ok(Boolean(threw), "run id traversal rejected");
  threw = null;
  try { await LC.readRunImage(final.id, "../../run.json"); } catch (e) { threw = e; }
  ok(Boolean(threw), "image name traversal rejected");
  threw = null;
  try { await LC.readRunImage(final.id, "sub/dir/x.webp"); } catch (e) { threw = e; }
  ok(Boolean(threw), "image name with slash rejected");
  threw = null;
  try { await LC.readRunArtifact(final.id, "jsonl"); } catch (e) { threw = e; }
  ok(!threw && (await LC.readRunArtifact(final.id, "jsonl")).fileName.includes("items-"), "jsonl artifact readable");

  // ── 8. stale running → interrupted ──
  console.log("• stale recovery");
  const staleDir = path.join(process.env.LEAD_CRAWLER_DATA_DIR, "2026-12-25", "run-20261225-010000-ab12cd");
  mkdirSync(path.join(staleDir, "images"), { recursive: true });
  writeFileSync(path.join(staleDir, "run.json"), JSON.stringify({
    id: "run-20261225-010000-ab12cd", status: "running",
    requestedAt: "2026-12-25T01:00:00.000Z", updatedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    finishedAt: null, requestedBy: { id: "x", phone: "x", fullName: null },
    params: { source: "both", city: "chalus", category: "villa", divarCityId: null, divarCityName: null, divarCategory: "villa", sheypoorCityPath: "chalus", sheypoorCategory: "villa-for-sale", maxItems: 40, maxPages: 8, delayMs: 1200, includeImages: true, divarCookieProvided: false },
    dayDir: "2026-12-25", dir: "2026-12-25/run-20261225-010000-ab12cd", excelFile: null, jsonlFile: "items-0100.jsonl",
    progress: { phase: "divar.details", collected: 5, processed: 2, total: 5, imagesSaved: 0 }, result: null, error: null,
  }, null, 2));
  const staleList = await LC.listRuns(10);
  const staleEntry = staleList.find((r) => r.id === "run-20261225-010000-ab12cd");
  ok(staleEntry && staleEntry.status === "interrupted", "stale running manifest surfaced as interrupted");
  const onDisk = JSON.parse(readFileSync(path.join(staleDir, "run.json"), "utf8"));
  ok(onDisk.status === "interrupted" && onDisk.error, "stale manifest persisted with explanation");

  // ── 9. panel config ──
  console.log("• config");
  const cfg = LC.panelConfig();
  ok(cfg.categories.some((c) => c.value === "villa" && c.label === "ویلا"), "panel config exposes categories with Persian labels");
  ok(cfg.limits.minDelayMs === 400, "panel config exposes rate-limit floor");

  console.log("──────────────────────────────────");
  console.log(`RESULT: {"passed":${passed},"total":${passed}} — ALL CHECKS PASSED`);
  process.exit(0);
})().catch((e) => {
  console.error("❌ TEST FAILURE:", e);
  console.error(`RESULT: {"passed":${passed},"failed":1}`);
  process.exit(1);
});
