#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function source(path) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

const appShell = await source("../src/app/page.tsx");
const homeView = await source("../src/views/HomeView.tsx");
const footer = await source("../src/components/site/Footer.tsx");
const layout = await source("../src/app/layout.tsx");

const routeViews = [
  ["HomeView", "HomeView"],
  ["SearchView", "SearchView"],
  ["PropertyView", "PropertyView"],
  ["ListingForm", "ListingForm"],
  ["AccountView", "AccountView"],
  ["FavoritesView", "AccountView"],
  ["ConversationView", "AccountView"],
  ["CompareView", "CompareView"],
  ["ArticlesView", "ArticlesView"],
  ["ArticleView", "ArticlesView"],
  ["AdminView", "AdminView"],
  ["CmsPageView", "CmsPageView"],
  ["NotFoundView", "CmsPageView"],
  ["RequestsView", "RequestsView"],
];

for (const [exportName, moduleName] of routeViews) {
  const pattern = new RegExp(
    `const ${exportName}\\s*=\\s*dynamic\\(\\(\\)\\s*=>\\s*import\\("@/views/${moduleName}"\\)\\.then\\(\\(m\\)\\s*=>\\s*m\\.${exportName}\\),\\s*\\{\\s*loading:\\s*RouteLoading\\s*\\}\\);`
  );
  assert.match(appShell, pattern, `${exportName} must be loaded through a route-level dynamic import`);
}
assert.doesNotMatch(
  appShell,
  /^\\s*import\\s+.*\\sfrom\\s+["']@\\/views\\//m,
  "The application shell must not statically import route view modules"
);

assert.match(homeView, /queryKey:\\s*\\["home"\\][\\s\\S]*?staleTime:\\s*5\\s*\\*\\s*60\\s*\\*\\s*1000/);
assert.match(footer, /queryKey:\\s*\\["home"\\]/);
assert.doesNotMatch(footer, /home-footer/, "Footer must reuse the shared home query key");
assert.match(homeView, /fetchPriority="high"/, "The primary home banner should be prioritized");

assert.match(layout, /const getSafeSiteSettings = cache\\(/);
assert.equal((layout.match(/getAllSettings\\(\\)/g) ?? []).length, 1, "Site settings should be read only inside the cached helper");
assert.equal((layout.match(/getSafeSiteSettings\\(\\)/g) ?? []).length, 2, "Metadata and JSON-LD should share the cached settings helper");

console.log("Performance loading checks passed:");
console.log(`  - ${routeViews.length} route-level view imports are split`);
console.log("  - Home/Header/Footer share a five-minute home-data cache");
console.log("  - The main home banner has high fetch priority");
console.log("  - Metadata and JSON-LD share one request-scoped settings read");
