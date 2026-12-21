/**
 * Provider-independent map platform regression tests.
 * Replaces the former test-neshan-sdk-runtime.mjs (kept as the same npm
 * script name for CI compatibility). Pure node — no browser, no network.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolveMapLibreRuntime } from "../src/lib/maps/maplibre-runtime.ts";
import { getNeshanMapKey } from "../src/lib/maps/neshan-config.ts";
import {
  OPENFREEMAP_STYLE_URLS,
  MAP_DEFAULT_LIGHT_STYLE,
  MAP_DEFAULT_DARK_STYLE,
  resolveStyleForTheme,
  buildProviderChain,
} from "../src/lib/maps/map-provider.ts";
import {
  validateBoundaryPolygon,
  geodesicRingAreaM2,
  parsePolygonJsonToPoints,
  parsePolygonJsonToRing,
  latLngListToPolygonJson,
  formatAreaFa,
} from "../src/lib/geo/geojson.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

// ── MapLibre runtime interop (preserved from the Neshan-era test) ──────────
class FakeMap {}
class FakeMarker {}
class FakePopup {}

const defaultRuntime = { Map: FakeMap, Marker: FakeMarker, Popup: FakePopup };
const moduleNamespace = {
  default: defaultRuntime,
  Map: FakeMap,
};

assert.equal(resolveMapLibreRuntime(moduleNamespace), defaultRuntime);
assert.equal(resolveMapLibreRuntime(defaultRuntime), defaultRuntime);
assert.throws(
  () => resolveMapLibreRuntime({ default: { Map: FakeMap, Popup: FakePopup } }),
  /Map, Marker and Popup/
);

// Legacy optional passthrough still resolves keys (the map NEVER requires them)
assert.equal(getNeshanMapKey({ NESHAN_MAP_WEB_KEY: "  web.runtime-key  " }), "web.runtime-key");
assert.equal(getNeshanMapKey({ NEXT_PUBLIC_NESHAN_MAP_KEY: "web.legacy-key" }), "web.legacy-key");
assert.equal(getNeshanMapKey({}), "");

// ── Provider configuration: documented OpenFreeMap styles ─────────────────
assert.deepEqual(Object.values(OPENFREEMAP_STYLE_URLS).sort(), [
  "https://tiles.openfreemap.org/styles/bright",
  "https://tiles.openfreemap.org/styles/dark",
  "https://tiles.openfreemap.org/styles/liberty",
  "https://tiles.openfreemap.org/styles/positron",
]);
assert.equal(MAP_DEFAULT_LIGHT_STYLE, OPENFREEMAP_STYLE_URLS.positron);
assert.equal(MAP_DEFAULT_DARK_STYLE, OPENFREEMAP_STYLE_URLS.dark);

assert.equal(resolveStyleForTheme("light"), MAP_DEFAULT_LIGHT_STYLE);
assert.equal(resolveStyleForTheme("dark"), MAP_DEFAULT_DARK_STYLE);
assert.equal(resolveStyleForTheme("light", { lightStyleUrl: " https://self-hosted/style.json " }), "https://self-hosted/style.json");
assert.equal(resolveStyleForTheme("dark", { darkStyleUrl: "" }), MAP_DEFAULT_DARK_STYLE);

// ── Provider chain: keyless by construction, no fallback loops ────────────
const keylessChain = buildProviderChain({ theme: "light", neshanMapKey: "" });
assert.equal(keylessChain.length, 2);
assert.equal(keylessChain[0].provider, "openfreemap");
assert.equal(keylessChain[keylessChain.length - 1].provider, "osm-raster");

const legacyChain = buildProviderChain({ theme: "dark", neshanMapKey: "web.key" });
assert.equal(legacyChain.length, 3);
assert.equal(legacyChain[1].provider, "neshan");
assert.match(String(legacyChain[1].styleUrl), /dark\.json$/);
assert.equal(legacyChain[legacyChain.length - 1].provider, "osm-raster");

// providers appear at most once → a downstream consumer can never loop forever
for (const chain of [keylessChain, legacyChain]) {
  const ids = chain.map((c) => c.provider);
  assert.equal(new Set(ids).size, ids.length, "provider chain must not repeat a provider");
}

// ── GeoJSON validation ────────────────────────────────────────────────────
const okSquare = {
  type: "Polygon",
  coordinates: [[[59.3925, 36.5214], [59.3935, 36.5214], [59.3935, 36.5224], [59.3925, 36.5224], [59.3925, 36.5214]]],
};
const okResult = validateBoundaryPolygon(okSquare);
assert.equal(okResult.ok, true);
assert.equal(okResult.polygon.ring.length, 5);

// coordinates rounded to 6 decimals, ring preserved
assert.equal(parsePolygonJsonToPoints(latLngListToPolygonJson([
  { lat: 36.5214, lng: 59.3925 },
  { lat: 36.5224, lng: 59.3925 },
  { lat: 36.5224, lng: 59.3935 },
])).length, 3);
assert.deepEqual(parsePolygonJsonToRing(JSON.stringify(okSquare))[0], [59.3925, 36.5214]);
assert.equal(parsePolygonJsonToPoints(null), null);
assert.equal(parsePolygonJsonToPoints("{bad"), null);

const invalidCases = [
  { type: "Point", coordinates: [1, 2] },                                   // wrong geometry type
  { type: "Polygon", coordinates: [[[59, 36], [60, 36], [60, 37]]] },       // unclosed ring
  { type: "Polygon", coordinates: [[[59, 36], [60, 36], [59, 36]]] },       // degenerate: fewer than 3 unique vertices
  { type: "Polygon", coordinates: [[[200, 36], [201, 36], [201, 37], [200, 37], [200, 36]]] }, // out of range
  { type: "Polygon", coordinates: [[[0, 0], [10, 0], [0, 10], [10, 10], [0, 0]]] },            // self-intersection (bowtie)
];
for (const bad of invalidCases) {
  const result = validateBoundaryPolygon(bad);
  assert.equal(result.ok, false, "expected rejection for " + JSON.stringify(bad));
}
assert.ok(validateBoundaryPolygon(JSON.stringify(okSquare).padEnd(9000, " ")).ok === false, "oversized payload rejected");

// ── Geodesic area: a 100m × 100m square on the Sento Road axis ≈ 1 hectare ─
const D2R = Math.PI / 180;
const metersPerDegLat = 111320;
const metersPerDegLng = 111320 * Math.cos(36.5214 * D2R);
const sideLat = 100 / metersPerDegLat;
const sideLng = 100 / metersPerDegLng;
const sentoSquare = [
  [59.3925, 36.5214],
  [59.3925 + sideLng, 36.5214],
  [59.3925 + sideLng, 36.5214 + sideLat],
  [59.3925, 36.5214 + sideLat],
];
const sentoArea = geodesicRingAreaM2(sentoSquare);
assert.ok(Math.abs(sentoArea - 10000) / 10000 < 0.01, `expected ~10000 m², got ${sentoArea}`);
assert.ok(okResult.polygon.areaM2 > 8000 && okResult.polygon.areaM2 < 13000, "validated polygon carries a realistic area");

// area formatting: m² only below 1 hectare, hectares included above it
assert.match(formatAreaFa(5000, (n) => String(n)), /5٬000 متر مربع$/);
assert.match(formatAreaFa(25000, (n) => String(n)), /متر مربع \(2\.5 هکتار\)$/);

// ── Source-level wiring guards (CI without a browser) ─────────────────────
const mapView = read("../src/components/site/MapView.tsx");
const stayMap = read("../src/components/site/StayMap.tsx");
const engine = read("../src/components/site/MapLibreMap.tsx");
const configRoute = read("../src/app/api/config/maps/route.ts");
const schema = read("../prisma/schema.prisma");
const bootstrap = read("../production-bootstrap.cjs");
const listingForm = read("../src/views/ListingForm.tsx");
const propertyView = read("../src/views/PropertyView.tsx");
const packageJson = JSON.parse(read("../package.json"));

assert.match(mapView, /from "@\/components\/site\/MapLibreMap"/);
assert.doesNotMatch(mapView, /NeshanMap/);
assert.match(stayMap, /from "@\/components\/site\/MapLibreMap"/);
assert.doesNotMatch(stayMap, /NeshanMap/);
assert.match(propertyView, /boundary=\{parsePolygonJsonToRing\(p\.boundaryGeoJson\)\}/);
assert.match(listingForm, /MapBoundaryEditor/);
assert.match(listingForm, /boundaryGeoJson: form\.boundaryGeoJson \?\? null/);

// the engine must work with zero configuration: style candidates are probed,
// and an inline raster candidate always terminates the chain. The chain order
// honors the administrator's provider preference (map.provider SystemSetting).
assert.match(engine, /fetchMapRuntimeConfig/);
assert.match(engine, /attemptCandidate/);
assert.match(engine, /buildProviderChain/);
assert.match(engine, /preferredProvider: config\.provider/);
assert.match(engine, /setRTLTextPlugin/);
assert.doesNotMatch(engine, /required|NESHAN_MAP_WEB_KEY/);

// /api/config/maps: admin-selected provider preference + optional overrides;
// a DB hiccup must degrade to env/defaults (the endpoint is never required)
assert.match(configRoute, /normalizeProviderPreference/);
assert.match(configRoute, /getAllSettings/);
assert.match(configRoute, /MAP_STYLE_LIGHT_URL/);
assert.match(configRoute, /MAP_STYLE_DARK_URL/);

// database safety: additive-only boundary columns + idempotent bootstrap
assert.match(schema, /boundaryGeoJson\s+String\?/);
assert.match(schema, /boundaryAreaM2\s+Float\?/);
assert.match(bootstrap, /ensurePropertyBoundarySchema/);
assert.match(bootstrap, /ADD COLUMN "boundaryGeoJson" TEXT/);

// single source of truth: there is exactly ONE production bootstrap — the root
// file. A stale duplicate used to live at scripts/production-bootstrap.cjs;
// copy-standalone copied it over the root file on EVERY build, silently
// dropping the newest additive migrations (boundary columns) from fresh
// deployments and regressing `npm run build` into P2022 prerender failures.
// The duplicate must stay deleted; both `npm run build` and copy-standalone
// consume the root file directly.
assert.equal(existsSync(new URL("../scripts/production-bootstrap.cjs", import.meta.url)), false, "scripts/production-bootstrap.cjs must not exist — the root production-bootstrap.cjs is the only bootstrap");
assert.match(read("../scripts/copy-standalone.mjs"), /projectRoot, "production-bootstrap\.cjs"/);

// no mandatory paid dependency: the map renders KEYLESS via OpenFreeMap and
// never requires a key. The Neshan SDK stays an OPTIONAL candidate — it is
// dynamically imported only when a Web key is configured (admin Settings),
// and the OSM raster inline style is the always-present last resort.
assert.ok(packageJson.dependencies["maplibre-gl"]);
assert.ok(packageJson.dependencies["@neshan-maps-platform/maplibre-sdk"]);
assert.equal(packageJson.dependencies.leaflet, undefined);
assert.equal(packageJson.dependencies["react-leaflet"], undefined);

console.log("PASS: map provider config, GeoJSON validation, geodesic area and platform wiring.");
