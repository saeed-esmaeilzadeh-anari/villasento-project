import assert from "node:assert/strict";
import { crawlAndAuditSite } from "../src/server/seo-autopilot/crawler.ts";

const origin = "https://www.vilasento.ir";
const calls = [];
const htmlOk = '<title>عنوان صفحه</title><meta name="description" content="توضیحات واقعی صفحه"><link rel="canonical" href="/property/one"><meta property="og:title" content="t"><meta property="og:description" content="d"><meta property="og:image" content="i"><h1>عنوان</h1><a href="/region/santoo-road">سنتو</a>';
const html404 = '<html><head><title>پیدا نشد</title></head><body><h1>404</h1></body></html>';

const result = await crawlAndAuditSite(origin, {
  maxUrls: 10,
  concurrency: 2,
  fetcher: async (input, init) => {
    const url = String(input);
    calls.push(url);
    assert.equal(init?.redirect, "manual", "crawler must not follow redirects automatically");
    if (url === origin + "/sitemap.xml") {
      return new Response(
        '<sitemapindex><sitemap><loc>/sitemap-properties.xml</loc></sitemap><sitemap><loc>https://attacker.example/external.xml</loc></sitemap></sitemapindex>',
        { status: 200, headers: { "content-type": "application/xml" } },
      );
    }
    if (url === origin + "/sitemap-properties.xml") {
      return new Response(
        '<urlset><url><loc>/property/one</loc></url><url><loc>/property/missing</loc></url><url><loc>https://evil.example/steal</loc></url></urlset>',
        { status: 200, headers: { "content-type": "application/xml" } },
      );
    }
    if (url === origin + "/property/one") {
      return new Response(htmlOk, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (url === origin + "/property/missing") {
      return new Response(html404, { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    throw new Error("Unexpected request URL: " + url);
  },
});

assert.equal(result.sitemapCount, 2);
assert.equal(result.discoveredUrlCount, 2, "off-origin loc entries must be ignored");
assert.equal(result.fetchedPageCount, 2);
assert.equal(result.pages[0].url, origin + "/property/one");
assert.equal(result.pages[0].audit.findings.length, 0);
assert.deepEqual(result.pages[0].audit.internalLinks, [origin + "/region/santoo-road"]);
assert.equal(result.findings.some((item) => item.ruleId === "http.error"), true);
assert.equal(calls.some((url) => url.includes("attacker.example") || url.includes("evil.example")), false);
console.log("✓ sitemap index traversal, same-origin restriction, redirect policy and page analysis");

const limitedCalls = [];
const limited = await crawlAndAuditSite(origin, {
  maxUrls: 1,
  fetcher: async (input) => {
    const url = String(input);
    limitedCalls.push(url);
    if (url.endsWith("/sitemap.xml")) {
      return new Response('<urlset><url><loc>/one</loc></url><url><loc>/two</loc></url></urlset>', {
        status: 200, headers: { "content-type": "application/xml" },
      });
    }
    return new Response(htmlOk, { status: 200, headers: { "content-type": "text/html" } });
  },
});
assert.equal(limited.discoveredUrlCount, 1);
assert.equal(limited.fetchedPageCount, 1);
assert.equal(limitedCalls.length, 2);
console.log("✓ URL cap");

const oversized = await crawlAndAuditSite(origin, {
  maxHtmlBytes: 64,
  fetcher: async (input) => {
    const url = String(input);
    if (url.endsWith("/sitemap.xml")) {
      return new Response('<urlset><url><loc>/large</loc></url></urlset>', {
        status: 200, headers: { "content-type": "application/xml" },
      });
    }
    return new Response("x".repeat(200), { status: 200, headers: { "content-type": "text/html" } });
  },
});
assert.equal(oversized.fetchedPageCount, 0);
assert.equal(oversized.errors[0]?.code, "PAGE_TOO_LARGE");
console.log("✓ response byte cap");

await assert.rejects(() => crawlAndAuditSite("https://www.vilasento.ir/path"), /siteOrigin/);
await assert.rejects(() => crawlAndAuditSite("file:///etc"), /siteOrigin/);
await assert.rejects(() => crawlAndAuditSite(origin, { concurrency: 0 }), /positive integers/);
console.log("✓ origin and crawler option validation");

console.log("\\nSEO Autopilot crawler tests passed.");
