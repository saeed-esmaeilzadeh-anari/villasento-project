import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const [layout, provider, propertyCard, landingPage, cityPage, regionPage] = await Promise.all([
  read("../src/app/layout.tsx"),
  read("../src/components/providers/QueryProvider.tsx"),
  read("../src/components/site/PropertyCard.tsx"),
  read("../src/app/l/[slug]/page.tsx"),
  read("../src/app/city/[slug]/page.tsx"),
  read("../src/app/region/[slug]/page.tsx"),
]);

assert.match(provider, /^"use client";/);
assert.match(provider, /new QueryClient\(/);
assert.match(provider, /<QueryClientProvider client=\{queryClient\}>\{children\}<\/QueryClientProvider>/);

assert.match(layout, /import \{ QueryProvider \} from "@\/components\/providers\/QueryProvider";/);
const providerStart = layout.indexOf("<QueryProvider>");
const providerEnd = layout.indexOf("</QueryProvider>");
const childrenPosition = layout.indexOf("{children}");
assert.ok(providerStart >= 0 && providerEnd > providerStart, "RootLayout must mount QueryProvider");
assert.ok(childrenPosition > providerStart && childrenPosition < providerEnd, "all route children must be under QueryProvider");

assert.match(propertyCard, /useQueryClient\(\)/);
assert.match(propertyCard, /useFavoriteItems\(\)/);
for (const [name, source] of [
  ["/l/[slug]", landingPage],
  ["/city/[slug]", cityPage],
  ["/region/[slug]", regionPage],
]) {
  assert.match(source, /import \{ PropertyCard \} from "@\/components\/site\/PropertyCard";/, name + " uses PropertyCard");
  assert.match(source, /<PropertyCard\b/, name + " renders PropertyCard");
}

console.log("Root React Query provider regression tests passed.");
