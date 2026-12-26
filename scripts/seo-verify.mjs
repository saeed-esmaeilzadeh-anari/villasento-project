#!/usr/bin/env node
/**
 * VillaSento — Technical SEO verification (GSC indexing recovery).
 *
 * Implements the 12-check remediation spec against the ACTUAL database state:
 * it reads records with Prisma (read-only: findMany/count — never writes) and
 * verifies the running server's real HTTP behaviour.
 *
 * Usage:
 *   npm run build && npm run start                    # terminal 1 (localhost)
 *   DATABASE_URL="file:../db/custom.db" npm run seo:verify   # terminal 2
 *   SEOTEST_URL=https://www.vilasento.ir DATABASE_URL=... npm run seo:verify
 *
 * SEOTEST_URL on the production host enables the domain-normalization checks
 * (http→https, apex→www); they are skipped for localhost by design.
 */
import { PrismaClient } from "@prisma/client";

const BASE = (process.env.SEOTEST_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const CANON_HOST = "www.vilasento.ir";
const IS_PROD_TARGET = /vilasento\.ir/.test(new URL(BASE).host);
const MIN_INDEXABLE_LISTINGS = 3;

// GSC "Page indexing → Not found (404)" sample URLs (validation failed 2026-12-12).
// The script re-classifies each one against the live DB before asserting.
const GSC_PROPERTY_SLUGS = [
  "villa-sang-siah-st-009", "villa-razaviyeh-st-002", "villa-mian-velayat-st-012",
  "villa-eshgh-abad-st-006", "villa-chalus-400m-vsl6tas8", "house-shahin-ghaleh-st-010",
  "house-nazariyeh-st-003", "house-asgarieh-st-007", "garden-villa-santoo-road-st-001",
  "garden-villa-reyhan-st-011", "garden-villa-karaj-mehrshahr-500m-vseexiar",
  "garden-villa-chahar-fasl-st-004", "garden-villa-bazmargan-st-008",
  "apartment-santoo-road-st-014", "apartment-ruh-abad-st-005",
];
const GSC_CITY_SLUGS = ["city-2qnyp9i02k", "city-2ltyp9mg2k"];

let passed = 0, failed = 0, skipped = 0;
const failures = [];
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(`${name}${detail ? ` — ${detail}` : ""}`); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}
function skip(name, why) { skipped++; console.log(`  ⊘ ${name} (skipped: ${why})`); }

async function get(path, init) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(BASE + path, { redirect: "manual", ...(init || {}) });
      const text = await res.text();
      return { res, text };
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1200));
    }
  }
  throw lastErr;
}
function locationOf(res) {
  const loc = res.headers.get("location") || "";
  try { return new URL(loc, BASE); } catch { return null; }
}

/**
 * Legacy city-{hash} slug — mirrors src/lib/placeSlug.ts legacyCitySlug().
 * Used ONLY to classify GSC legacy URLs against real DB cities.
 */
function legacyCitySlug(name) {
  return "city-" + Buffer.from(name, "utf8").toString("base64")
    .replace(/[^a-zA-Z0-9]/g, "").slice(0, 10).toLowerCase();
}

async function main() {
  const db = new PrismaClient();
  console.log(`\nVillaSento SEO verification → ${BASE}\n`);

  const now = new Date();
  const publishedWhere = { status: "PUBLISHED", OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };

  // sitemap is fetched once up front — several checks reuse it
  const { res: smRes0, text: sm0 } = await get("/sitemap.xml");
  const urls0 = smRes0.status === 200
    ? [...sm0.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])
    : [];

  try {
    // ── 1. Published property → HTTP 200 ─────────────────────────
    console.log("1. published property → 200");
    const published = await db.property.findFirst({
      where: { ...publishedWhere, transactionType: { not: "STAY" }, slug: { not: null } },
      select: { slug: true, id: true }, orderBy: { updatedAt: "desc" },
    });
    if (!published) skip("published property 200", "no published non-STAY property in DB");
    else {
      const { res } = await get(`/property/${encodeURIComponent(published.slug)}`);
      check(`GET /property/${published.slug} → 200`, res.status === 200, `status ${res.status}`);
    }

    // ── 2. Unpublished / deleted property → 404/410 ──────────────
    console.log("2. unpublished & deleted property → 404/410");
    const unpublished = await db.property.findFirst({
      where: { NOT: { ...publishedWhere } }, select: { slug: true, status: true },
    });
    if (unpublished?.slug) {
      const { res } = await get(`/property/${encodeURIComponent(unpublished.slug)}`);
      check(`unpublished (${unpublished.status}) /property/${unpublished.slug} → 404/410`,
        res.status === 404 || res.status === 410, `status ${res.status}`);
      const { text } = await get(`/property/${encodeURIComponent(unpublished.slug)}`);
      check("unpublished property page is noindex (defence in depth)", /noindex|404|پیدا نشد/i.test(text));
    } else skip("unpublished property 404", "no unpublished property in DB");

    // GSC 404 set: every slug must be classified from the DB, never guessed.
    for (const slug of GSC_PROPERTY_SLUGS) {
      const row = await db.property.findFirst({ where: { slug } });
      if (row && row.status === "PUBLISHED") {
        const { res } = await get(`/property/${encodeURIComponent(slug)}`);
        check(`GSC slug now published: /property/${slug} → 200/308`, res.status === 200 || res.status === 308, `status ${res.status}`);
      } else {
        const { res } = await get(`/property/${encodeURIComponent(slug)}`);
        check(`GSC 404 retained: /property/${slug} → 404/410`,
          res.status === 404 || res.status === 410, `status ${res.status}`);
      }
    }

    // ── 3. Invalid property slug → 404 ───────────────────────────
    console.log("3. invalid property slug → 404");
    for (const bad of ["vs-seo-verify-nonexistent-000", "/&", "/$"]) {
      const { res } = await get(`/property/${encodeURIComponent(bad)}`);
      check(`/property/${bad} → 404`, res.status === 404, `status ${res.status}`);
    }

    // ── 4. Valid city → 200 (+ legacy city URL recovery) ─────────
    console.log("4. valid city → 200 & legacy city URLs recovered");
    const cityCounts = await db.property.groupBy({ by: ["cityId"], where: publishedWhere, _count: { _all: true } });
    const bestCityId = cityCounts.sort((a, b) => b._count._all - a._count._all)[0]?.cityId;
    const cities = await db.city.findMany({ select: { id: true, name: true } });
    const bestCity = cities.find((c) => c.id === bestCityId);
    if (!bestCity) skip("valid city 200", "no city with published inventory");
    else {
      // The canonical city URL is whatever the app itself publishes in the
      // sitemap (single source of truth — no duplicated slug logic here).
      const cityUrl = urls0.find((u) => u.includes("/city/"));
      if (!cityUrl) skip("valid city 200", "no city URL in sitemap yet");
      else {
        const { res, text } = await get(new URL(cityUrl).pathname);
        check(`GET ${new URL(cityUrl).pathname} (${bestCity.name}) → 200`, res.status === 200, `status ${res.status}`);
        check("city page has canonical", /<link rel="canonical"/i.test(text));
        check("city page has unique inventory or honest empty-state",
          text.includes("آگهی") || text.includes("ثبت نشده"));
      }
    }

    // legacy city-{hash} refs → verified redirect or 404 (data-driven)
    for (const ref of GSC_CITY_SLUGS) {
      const match = cities.find((c) => legacyCitySlug(c.name) === ref || c.id === ref);
      const { res } = await get(`/city/${ref}`);
      if (match) {
        const loc = locationOf(res);
        check(`legacy /city/${ref} → permanent redirect to canonical city`, res.status === 308 || res.status === 301, `status ${res.status}`);
        check(`legacy /city/${ref} target is a real city slug`, !!loc && loc.pathname.startsWith("/city/"), loc?.pathname || "no location");
        if (loc) {
          const final = await get(loc.pathname + loc.search);
          check(`legacy city redirect resolves to 200 (${loc.pathname})`, final.res.status === 200, `status ${final.res.status}`);
        }
      } else {
        check(`unknown legacy /city/${ref} → 404 (never a homepage redirect)`, res.status === 404, `status ${res.status}`);
      }
    }

    // ── 5. Invalid city → 404 ────────────────────────────────────
    console.log("5. invalid city → 404");
    {
      const { res } = await get("/city/does-not-exist-xyz-000");
      check("/city/does-not-exist-xyz-000 → 404", res.status === 404, `status ${res.status}`);
    }

    // ── 6. HTTP domain → HTTPS canonical domain (permanent chain) ─
    console.log("6. domain normalization (production target only)");
    if (!IS_PROD_TARGET) {
      skip("http→https redirect", "SEOTEST_URL is not the production host");
      skip("apex→www redirect", "SEOTEST_URL is not the production host");
    } else {
      // Follow up to 3 permanent hops; the chain must land on
      // https://www.vilasento.ir with no loops and no temporary hops.
      for (const origin of ["http://vilasento.ir", "http://www.vilasento.ir", "https://vilasento.ir"]) {
        let url = origin + "/sitemap.xml", hops = [], landed = false, loop = false;
        for (let i = 0; i < 3; i++) {
          let res = null;
          for (let attempt = 0; attempt < 3 && !res; attempt++) {
            try { res = await fetch(url, { redirect: "manual" }); }
            catch { await new Promise((r) => setTimeout(r, 1500)); }
          }
          if (!res) { hops.push("unreachable"); break; }
          const loc = res.headers.get("location");
          if (!loc) { landed = (new URL(url).host === CANON_HOST && new URL(url).protocol === "https:"); break; }
          hops.push(`${res.status} → ${loc}`);
          if (res.status !== 301 && res.status !== 308) { landed = false; break; }
          const next = new URL(loc, url);
          if (next.href === url) { loop = true; break; }
          url = next.href;
        }
        check(`${origin} → permanent redirect chain, no loops`, !loop && hops.length > 0 && !hops.includes("unreachable"), hops.join(" | ") || "no hops");
        check(`${origin} lands on https://${CANON_HOST}`, landed || new URL(url).host === CANON_HOST, `final: ${url}`);
      }
    }

    // ── 7. Canonical URL matches actual public URL ───────────────
    console.log("7. canonical matches actual URL");
    if (published) {
      const path = `/property/${encodeURIComponent(published.slug)}`;
      const { text } = await get(path);
      const m = /<link rel="canonical" href="([^"]+)"/i.exec(text);
      check("property canonical present", !!m, "no canonical tag");
      check(`property canonical == https://${CANON_HOST}${path}`,
        !!m && m[1] === `https://${CANON_HOST}${path}`, m?.[1]);
    }

    // ── 8. Sitemap contains no deleted properties ────────────────
    console.log("8. sitemap ↔ database consistency");
    const { res: smRes, text: sm } = await get("/sitemap.xml");
    check("sitemap.xml → 200", smRes.status === 200, `status ${smRes.status}`);
    const urls = [...sm.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    check("sitemap has URLs", urls.length > 0);
    check("all sitemap URLs are https + canonical host",
      urls.every((u) => u.startsWith(`https://${CANON_HOST}`)), urls.find((u) => !u.startsWith(`https://${CANON_HOST}`)));
    const smProperties = urls.filter((u) => u.includes("/property/"));
    let stale = 0;
    for (const u of smProperties) {
      const slug = decodeURIComponent(new URL(u).pathname.split("/")[2]);
      const row = await db.property.findFirst({ where: { slug } });
      if (!row || row.status !== "PUBLISHED" || row.transactionType === "STAY") stale++;
    }
    check(`all ${smProperties.length} sitemap /property/ URLs are published non-STAY rows`, stale === 0, `${stale} stale`);
    const smCities = urls.filter((u) => u.includes("/city/"));
    check("no legacy city-{hash} URLs in sitemap", smCities.every((u) => !/\/city\/city-/.test(u)));
    check("no /new-listing, /search or garbage URLs in sitemap",
      !urls.some((u) => /\/(new-listing|search)($|\?|\/)|\/&|\/\$/.test(u)));

    // ── 9. Sitemap URLs are accessible ───────────────────────────
    console.log("9. sitemap URLs accessible");
    // Sitemap URLs are absolute canonical URLs (production host). When the
    // target is a local server, rewrite the origin to BASE so we verify the
    // same paths on the instance under test; against production it is identity.
    const sample = urls.slice(0, 60).map((u) => {
      const parsed = new URL(u);
      return BASE + parsed.pathname + parsed.search;
    });
    let bad = 0, badList = [];
    for (const u of sample) {
      try {
        const r = await fetch(u, { redirect: "follow" });
        if (r.status >= 400) { bad++; badList.push(`${r.status} ${u}`); }
      } catch { bad++; badList.push(`ERR ${u}`); }
    }
    check(`${sample.length}/${urls.length} sitemap URLs sampled → all < 400`, bad === 0, badList.slice(0, 5).join("; "));

    // ── 10. robots.txt does not block important public routes ────
    console.log("10. robots.txt");
    {
      const { res, text } = await get("/robots.txt");
      check("robots.txt → 200", res.status === 200, `status ${res.status}`);
      const disallows = [...text.matchAll(/^disallow:\s*(\S+)\s*$/gim)].map((m) => m[1]);
      const important = ["/property/", "/city/", "/articles", "/stay", "/l/buy-villa", "/"];
      const blocked = important.filter((p) => disallows.some((d) => d !== "" && p.startsWith(d)));
      check("no important public route disallowed", blocked.length === 0, blocked.join(", "));
      check("/api/ disallowed", disallows.includes("/api/"));
      check("/go/ disallowed (tracked redirect codes)", disallows.includes("/go/"));
      check(`sitemap declared`, /sitemap:\s*https:\/\/www\.vilasento\.ir\/sitemap\.xml/i.test(text));
    }

    // ── 11. Private pages are not indexable ──────────────────────
    console.log("11. private pages not indexable");
    {
      for (const p of ["/dashboard/marketing", "/host/stays", "/marketing/unsubscribe"]) {
        const { res, text } = await get(p);
        if (res.status >= 300 && res.status < 400) { skip(`noindex ${p}`, `redirects (${res.status})`); continue; }
        const meta = /<meta name="robots" content="([^"]+)"/i.exec(text)?.[1] ?? "";
        const xr = res.headers.get("x-robots-tag") ?? "";
        check(`${p} noindex`, res.status >= 400 || /noindex/i.test(meta) || /noindex/i.test(xr), `meta="${meta}" x-robots="${xr}"`);
      }
      const shareRow = published
        ? await db.property.findFirst({ where: { ...publishedWhere, id: published.id }, select: { slug: true } })
        : null;
      const { res: shareRes, text: shareText } = await get(`/property/${encodeURIComponent(shareRow?.slug ?? "x")}/share`);
      if (shareRes.status === 200) {
        const meta = /<meta name="robots" content="([^"]+)"/i.exec(shareText)?.[1] ?? "";
        check("/property/{slug}/share noindex", /noindex/i.test(meta), `meta="${meta}"`);
      } else skip("share page noindex", `status ${shareRes.status}`);
      const { res: apiRes } = await get("/api/faqs");
      check("API X-Robots-Tag noindex", (apiRes.headers.get("x-robots-tag") || "").includes("noindex"));
      // bare legacy paths recovered
      const s = await get("/search");
      check("/search → 301 to /#/search", s.res.status === 301 && (s.res.headers.get("location") || "").includes("/#/search"),
        `status ${s.res.status} loc ${s.res.headers.get("location")}`);
      const n = await get("/new-listing");
      check("/new-listing → 301 to /#/new-listing", n.res.status === 301 && (n.res.headers.get("location") || "").includes("/#/new-listing"),
        `status ${n.res.status} loc ${n.res.headers.get("location")}`);
    }

    // ── 12. No unexpected 500/503 ────────────────────────────────
    console.log("12. no unexpected server errors");
    {
      const probes = ["/", "/articles", "/l/buy-villa", "/l/rent-villa", "/stay",
        `/property/${published ? encodeURIComponent(published.slug) : "x"}`,
        "/city/mashhad", "/region/santoo-road", "/sitemap.xml", "/robots.txt"];
      const errs = [];
      for (const p of probes) {
        const { res } = await get(p);
        if (res.status >= 500) errs.push(`${res.status} ${p}`);
      }
      check(`no 5xx on ${probes.length} key routes`, errs.length === 0, errs.join(", "));
    }

    console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
    if (failed) {
      console.log("\nFailed checks:");
      for (const f of failures) console.log(`  - ${f}`);
      process.exitCode = 1;
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => { console.error("Unexpected failure:", e); process.exit(1); });
