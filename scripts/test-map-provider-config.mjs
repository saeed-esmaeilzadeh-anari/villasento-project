/**
 * Settings-driven map provider regression tests.
 *
 * Verifies that both map engines stay intact and that the active engine is
 * selectable from Admin → Settings without any code change:
 * - buildProviderChain reorders candidates per the admin-selected provider
 *   ("neshan" first when a Web key exists) while the safety chain itself
 *   (each candidate tried at most once, OSM raster last) stays invariant.
 * - /api/config/maps exposes activeProvider + the settings-sourced Neshan key
 *   with DB-failure tolerance.
 * - The Admin Settings UI renders the provider selector and the Neshan key.
 * - Build repairs: Neshan SDK dependency, Refund.bookingId schema field,
 *   MapView/StayMap type fixes.
 *
 * Pure node — no browser, no network. Run: npm run test:map-provider-config
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const { buildProviderChain, OPENFREEMAP_STYLE_URLS } = await import("../src/lib/maps/map-provider.ts");

const [
  mapProviderSource,
  mapConfigSource,
  configRouteSource,
  engineSource,
  settingsServerSource,
  adminSettingsSource,
  mapViewSource,
  stayMapSource,
  packageJsonSource,
  schemaSource,
] = await Promise.all([
  read("../src/lib/maps/map-provider.ts"),
  read("../src/lib/maps/map-config.ts"),
  read("../src/app/api/config/maps/route.ts"),
  read("../src/components/site/MapLibreMap.tsx"),
  read("../src/server/settings.ts"),
  read("../src/views/admin/Settings.tsx"),
  read("../src/components/site/MapView.tsx"),
  read("../src/components/site/StayMap.tsx"),
  read("../package.json"),
  read("../prisma/schema.prisma"),
]);

const providers = (chain) => chain.map((c) => c.provider);

// ── Chain ordering: settings-driven first candidate, invariant safety net ──
const theme = { theme: "light" };

// Default (no preference): keyless OpenFreeMap-first legacy behavior
assert.deepEqual(providers(buildProviderChain(theme)), ["openfreemap", "osm-raster"]);

// Default + Neshan key: OpenFreeMap first, Neshan secondary (legacy order kept)
assert.deepEqual(
  providers(buildProviderChain({ ...theme, neshanMapKey: "k" })),
  ["openfreemap", "neshan", "osm-raster"]
);

// Admin picked "maplibre": identical legacy order even with a key present
assert.deepEqual(
  providers(buildProviderChain({ ...theme, neshanMapKey: "k", preferredProvider: "maplibre" })),
  ["openfreemap", "neshan", "osm-raster"]
);

// Admin picked "neshan" + key: Neshan engine first, full chain preserved below
const neshanFirst = buildProviderChain({ ...theme, neshanMapKey: "k", preferredProvider: "neshan" });
assert.deepEqual(providers(neshanFirst), ["neshan", "openfreemap", "osm-raster"]);
assert.equal(neshanFirst[0].kind, "url");
assert.ok(neshanFirst[0].styleUrl.startsWith("https://static.neshan.org/sdk/maplibre/styles/"));

// Admin picked "neshan" but no key: graceful fall-through to OpenFreeMap-first
assert.deepEqual(
  providers(buildProviderChain({ ...theme, preferredProvider: "neshan" })),
  ["openfreemap", "osm-raster"]
);

// Dark theme keeps using the dark Neshan style in both orders
const darkNeshan = buildProviderChain({ theme: "dark", neshanMapKey: "k", preferredProvider: "neshan" });
assert.ok(darkNeshan[0].styleUrl.endsWith("/dark.json"));
const darkDefault = buildProviderChain({ theme: "dark", neshanMapKey: "k", preferredProvider: "maplibre" });
assert.ok(darkDefault[1].styleUrl.endsWith("/dark.json"));

// OpenFreeMap styles stay untouched
assert.equal(buildProviderChain(theme)[0].styleUrl, OPENFREEMAP_STYLE_URLS.positron);

// OSM raster is ALWAYS the last candidate — the safety net can never be dropped
for (const preferred of [null, "maplibre", "neshan"]) {
  for (const key of [null, "", "k"]) {
    const chain = buildProviderChain({ theme: "light", neshanMapKey: key, preferredProvider: preferred });
    assert.equal(chain[chain.length - 1].provider, "osm-raster", "OSM raster stays last");
  }
}

// ── Server settings: keys exist, raw accessor exposed ──
assert.match(settingsServerSource, /"map\.activeProvider": "maplibre"/);
assert.match(settingsServerSource, /"map\.neshanKey": ""/);
assert.match(settingsServerSource, /export async function getStoredSetting/);

// ── /api/config/maps: settings-driven provider + DB-failure tolerance ──
assert.match(configRouteSource, /getStoredSetting\("map\.activeProvider"\)/);
assert.match(configRouteSource, /getStoredSetting\("map\.neshanKey"\)/);
assert.match(configRouteSource, /MAP_ACTIVE_PROVIDER/);
assert.match(configRouteSource, /activeProvider: resolveActiveProvider/);
assert.match(configRouteSource, /try \{[\s\S]*getStoredSetting[\s\S]*\} catch \{/);
// stored Neshan key wins over env, env stays the fallback
assert.match(configRouteSource, /\(storedNeshanKey \?\? ""\)\.trim\(\) \|\| getNeshanMapKey\(env\)/);

// ── Client config: parses + defaults the active provider ──
assert.match(mapConfigSource, /activeProvider: PreferredMapProvider/);
assert.match(mapConfigSource, /activeProvider: "maplibre"/);
assert.match(mapConfigSource, /data\.activeProvider === "neshan" \? "neshan" : "maplibre"/);

// ── Engine: passes the settings choice into the chain builder ──
assert.match(engineSource, /preferredProvider: config\.activeProvider/);
// both engines stay implemented (Neshan SDK branch + maplibre-gl branch)
assert.match(engineSource, /import\("@neshan-maps-platform\/maplibre-sdk"\)/);
assert.match(engineSource, /import\("maplibre-gl"\)/);
assert.match(engineSource, /apiKey: key/);

// ── Admin Settings UI: provider selector + Neshan key field ──
assert.match(adminSettingsSource, /key: "map\.activeProvider"/);
assert.match(adminSettingsSource, /key: "map\.neshanKey"/);
assert.match(adminSettingsSource, /type: "select"/);
assert.match(adminSettingsSource, /value=\{o\.value\}>\{o\.label\}/);

// ── Consumers keep rendering the single settings-aware engine ──
assert.match(mapViewSource, /<MapLibreMap/);
assert.match(stayMapSource, /<MapLibreMap/);
assert.doesNotMatch(mapViewSource, /provider=\{["']/);
assert.doesNotMatch(stayMapSource, /provider=\{["']/);

// ── Build repairs keep the source compiling ──
assert.match(packageJsonSource, /"@neshan-maps-platform\/maplibre-sdk": "\^5\.24\.4"/);
assert.match(packageJsonSource, /"test:map-provider-config"/);
assert.match(schemaSource, /model Refund \{[\s\S]*?bookingId\s+String[\s\S]*?@@index\(\[bookingId\]\)/);
assert.match(mapViewSource, /import type \{ LngLatRing \} from "@\/lib\/geo\/geojson"/);
assert.match(mapViewSource, /const boundaryRef = useRef<MapBoundary>\(null\)/);
assert.match(mapViewSource, /import type \{ GeoJSONSource \} from "maplibre-gl"/);
assert.match(stayMapSource, /Popup as MLPopup/);

console.log("test-map-provider-config: all assertions passed");
