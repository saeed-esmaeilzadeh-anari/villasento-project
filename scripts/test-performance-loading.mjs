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

const expectedImports = [
  'const HomeView = dynamic(() => import("@/views/HomeView").then((m) => m.HomeView), { loading: RouteLoading });',
  'const SearchView = dynamic(() => import("@/views/SearchView").then((m) => m.SearchView), { loading: RouteLoading });',
  'const PropertyView = dynamic(() => import("@/views/PropertyView").then((m) => m.PropertyView), { loading: RouteLoading });',
  'const ListingForm = dynamic(() => import("@/views/ListingForm").then((m) => m.ListingForm), { loading: RouteLoading });',
  'const AccountView = dynamic(() => import("@/views/AccountView").then((m) => m.AccountView), { loading: RouteLoading });',
  'const FavoritesView = dynamic(() => import("@/views/AccountView").then((m) => m.FavoritesView), { loading: RouteLoading });',
  'const ConversationView = dynamic(() => import("@/views/AccountView").then((m) => m.ConversationView), { loading: RouteLoading });',
  'const CompareView = dynamic(() => import("@/views/CompareView").then((m) => m.CompareView), { loading: RouteLoading });',
  'const ArticlesView = dynamic(() => import("@/views/ArticlesView").then((m) => m.ArticlesView), { loading: RouteLoading });',
  'const ArticleView = dynamic(() => import("@/views/ArticlesView").then((m) => m.ArticleView), { loading: RouteLoading });',
  'const AdminView = dynamic(() => import("@/views/AdminView").then((m) => m.AdminView), { loading: RouteLoading });',
  'const CmsPageView = dynamic(() => import("@/views/CmsPageView").then((m) => m.CmsPageView), { loading: RouteLoading });',
  'const NotFoundView = dynamic(() => import("@/views/CmsPageView").then((m) => m.NotFoundView), { loading: RouteLoading });',
  'const RequestsView = dynamic(() => import("@/views/RequestsView").then((m) => m.RequestsView), { loading: RouteLoading });',
];

for (const statement of expectedImports) {
  assert.ok(appShell.includes(statement), "Missing dynamic route import: " + statement);
}
assert.doesNotMatch(
  appShell,
  /^\s*import\s+.*\sfrom\s+["']@\/views\//m,
  "The application shell must not statically import route view modules"
);

assert.match(homeView, /queryKey:\s*\["home"\][\s\S]*?staleTime:\s*5\s*\*\s*60\s*\*\s*1000/);
assert.match(footer, /queryKey:\s*\["home"\]/);
assert.doesNotMatch(footer, /home-footer/, "Footer must reuse the shared home query key");
assert.match(homeView, /fetchPriority="high"/, "The main home banner should be prioritized");

assert.match(layout, /const getSafeSiteSettings = cache\(/);
assert.equal((layout.match(/getAllSettings\(\)/g) ?? []).length, 1, "Site settings should be read only inside the cached helper");
assert.equal((layout.match(/getSafeSiteSettings\(\)/g) ?? []).length, 2, "Metadata and JSON-LD should share the cached settings helper");

console.log("Performance loading checks passed:");
console.log("  - " + expectedImports.length + " route-level view imports are split");
console.log("  - Home/Header/Footer share a five-minute home-data cache");
console.log("  - The main home banner has high fetch priority");
console.log("  - Metadata and JSON-LD share one request-scoped settings read");
