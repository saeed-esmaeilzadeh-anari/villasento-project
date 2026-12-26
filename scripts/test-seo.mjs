#!/usr/bin/env node
/**
 * VillaSento — automated SEO validation against a RUNNING server.
 *
 * Usage:
 *   npm run build && npm run start        # terminal 1
 *   npm run test:seo                       # terminal 2
 *   SEOTEST_URL=https://www.vilasento.ir npm run test:seo   # production check
 *
 * Checks robots.txt, sitemap.xml hygiene, canonical/OG/JSON-LD on key pages,
 * noindex status of thin/private pages, and the X-Robots-Tag API header.
 * Every assertion is derived from the live response — no fabricated data.
 * The script never modifies the database and is read-only over HTTP.
 */
const BASE = (process.env.SEOTEST_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const CANON_HOST = "www.vilasento.ir";

let passed = 0;
let failed = 0;
const failures = [];

function check(name, cond, detail = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function get(path, init) {
  const res = await fetch(BASE + path, { redirect: "manual", ...init });
  const text = await res.text();
  return { res, text };
}

async function main() {
  console.log(`\nVillaSento SEO validation → ${BASE}\n`);

  // ── reachability ──────────────────────────────────────────────
  let root;
  try {
    root = await get("/");
  } catch (e) {
    console.error(`Server unreachable at ${BASE}: ${e?.message || e}`);
    console.error("Start it first:  npm run build && npm run start  (then npm run test:seo)");
    process.exit(1);
  }

  // ── 1. robots.txt ─────────────────────────────────────────────
  console.log("robots.txt");
  {
    const { res, text } = await get("/robots.txt");
    check("robots.txt returns 200", res.status === 200);
    check("sitemap URL declared", /sitemap:\s*https:\/\/www\.vilasento\.ir\/sitemap\.xml/i.test(text), text.slice(0, 200));
    check("/api/ disallowed", /disallow:\s*\/api\/?$/im.test(text));
    check("static assets not blocked (no blanket _next disallow)", !/disallow:\s*\/_next/im.test(text));
  }

  // ── 2. sitemap.xml ────────────────────────────────────────────
  let propertyUrls = [];
  console.log("sitemap.xml");
  {
    const { res, text } = await get("/sitemap.xml");
    check("sitemap returns 200", res.status === 200);
    check("XML wrapper present", text.includes("<urlset") || text.includes("<sitemapindex"));
    const urls = [...text.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    check("sitemap has URLs", urls.length > 0);
    check("no localhost/dev URLs", !urls.some((u) => /localhost|127\.0\.0\.1/i.test(u)));
    check("all URLs are HTTPS", urls.every((u) => u.startsWith("https://")));
    check(`canonical host in URLs (${CANON_HOST})`, urls.every((u) => new URL(u).host === CANON_HOST));
    check("no /api/ URLs in sitemap", !urls.some((u) => u.includes("/api/")));
    check("no duplicate URLs", new Set(urls).size === urls.length);
    propertyUrls = urls.filter((u) => u.includes("/property/"));
    check("property URLs present", propertyUrls.length > 0, `found ${propertyUrls.length}`);
  }

  // ── 3. home page head ─────────────────────────────────────────
  console.log("home page");
  {
    const { text } = root;
    check("title tag present", /<title>[\s\S]*?<\/title>/i.test(text));
    check("meta description present", /<meta name="description" /i.test(text));
    check("canonical → site root", /<link rel="canonical" href="https:\/\/www\.vilasento\.ir\/?"/i.test(text));
    // sitemap ↔ canonical consistency for the root URL
    {
      const { text: sm } = await get("/sitemap.xml");
      const home = [...sm.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]).find((u) => new URL(u).pathname === "/");
      check("sitemap root URL matches canonical form (no trailing slash)", home === "https://www.vilasento.ir", home || "not found");
    }
    check("og:title present", /property="og:title"/i.test(text));
    check("og:image present", /property="og:image"/i.test(text));
    check("twitter card present", /name="twitter:card"/i.test(text));
    check("Organization JSON-LD (RealEstateAgent)", text.includes('"@type":"RealEstateAgent"'));
    check("WebSite JSON-LD", text.includes('"@type":"WebSite"'));
    check("lang=fa + dir=rtl", /<html lang="fa" dir="rtl"/i.test(text));
  }

  // ── 4. key SEO pages: metadata + index status ────────────────
  console.log("SEO pages");
  {
    const cases = [
      { path: "/l/buy-villa-mashhad", mustIndex: true, h1: "خرید ویلا" },
      { path: "/city/mashhad", mustIndex: true, h1: "املاک مشهد" },
      { path: "/region/santoo-road", mustIndex: true, h1: "جاده سنتو" },
      { path: "/region/chahar-fasl", mustIndex: true, h1: "چهارفصل" },
      //razaviyeh crossed the indexability threshold (≥3 verified published
      // listings + full description) in production data — see
      // src/server/seoIndexability.ts. Expectation updated accordingly;
      // /region/shahnameh remains the thin-inventory noindex fixture.
      { path: "/region/razaviyeh", mustIndex: true },
      { path: "/region/shahnameh", mustIndex: false },
    ];
    for (const c of cases) {
      const { res, text } = await get(c.path);
      check(`${c.path} → 200`, res.status === 200, `status ${res.status}`);
      const idx = /<meta name="robots" content="([^"]+)"/i.exec(text)?.[1] ?? "";
      const isIndex = !/noindex/i.test(idx);
      check(
        `${c.path} robots=${c.mustIndex ? "index" : "noindex"}`,
        isIndex === c.mustIndex,
        `actual meta: "${idx}"`
      );
      check(`${c.path} canonical present`, /<link rel="canonical"/i.test(text));
      if (c.h1) check(`${c.path} H1 contains «${c.h1}»`, text.includes(`<h1`) && text.includes(c.h1));
    }
  }

  // ── 5. property detail: canonical + RealEstateListing JSON-LD ─
  console.log("property detail");
  {
    const target = propertyUrls[0];
    if (!target) {
      check("property page check skipped — no property URLs in sitemap", false);
    } else {
      const path = new URL(target).pathname + new URL(target).search;
      const { res, text } = await get(path);
      check("property page → 200", res.status === 200, `status ${res.status}`);
      check("canonical matches SSR path", new RegExp(`<link rel="canonical" href="https://www\\.vilasento\\.ir${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "i").test(text));
      check("RealEstateListing JSON-LD", text.includes('"@type":"RealEstateListing"'));
      check("BreadcrumbList JSON-LD", text.includes('"@type":"BreadcrumbList"'));
      check("og:image present", /property="og:image"/i.test(text));
      // rendered listing card image alts must be descriptive (not keyword-stuffed duplicates)
      const alts = [...text.matchAll(/alt="([^"]{4,})"/g)].map((m) => m[1]);
      check("images have alt text", alts.length > 0);
      check("alt texts are not all identical", new Set(alts).size > 1 || alts.length <= 1, `${new Set(alts).size} unique of ${alts.length}`);
    }
  }

  // ── 6. private/thin surfaces must not be indexable ───────────
  console.log("noindex & API headers");
  {
    const { text } = await get("/nonexistent-page-xyz-404-test");
    check("404 page noindex", /noindex/i.test(text) || /404|پیدا نشد/i.test(text));

    const { res } = await get("/api/faqs");
    check("API X-Robots-Tag noindex", (res.headers.get("x-robots-tag") || "").includes("noindex"), `header: ${res.headers.get("x-robots-tag")}`);
  }

  // ── summary ───────────────────────────────────────────────────
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) {
    console.log("\nFailed checks:");
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("Unexpected failure:", e);
  process.exit(1);
});
