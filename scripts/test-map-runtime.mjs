/**
 * Provider-independent map platform regression tests.
 * Replaces the former test-neshan-sdk-runtime.mjs (kept as the same npm
 * script name for CI compatibility). Pure node — no browser, no network.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveMapLibreRuntime } from "../src/lib/maps/maplibre-runtime.ts";
import { mergeMapStyleWithApplicationLayers } from "../src/lib/maps/map-style.ts";
import { circleToBounds, distanceMeters } from "../src/lib/maps/map-geometry.ts";
import { setSatellite } from "../src/lib/maps/satellite.ts";
import { applyVazirmatnMapFonts, resolveVazirmatnMapFontFamily, VAZIRMATN_MAP_FONTS } from "../src/lib/maps/map-fonts.ts";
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

// ── Local Vazirmatn map fonts: use local faces and preserve weight variants ──
assert.equal(resolveVazirmatnMapFontFamily("Noto Sans Regular"), VAZIRMATN_MAP_FONTS.regular);
assert.equal(resolveVazirmatnMapFontFamily("Open Sans Medium"), VAZIRMATN_MAP_FONTS.medium);
assert.equal(resolveVazirmatnMapFontFamily("Noto Sans SemiBold"), VAZIRMATN_MAP_FONTS.semiBold);
assert.equal(resolveVazirmatnMapFontFamily("Noto Sans Bold"), VAZIRMATN_MAP_FONTS.bold);
assert.equal(resolveVazirmatnMapFontFamily("Noto Sans Black"), VAZIRMATN_MAP_FONTS.black);

const originalDocument = globalThis.document;
const requestedMapFonts = [];
globalThis.document = {
  fonts: {
    load: async (descriptor) => {
      requestedMapFonts.push(descriptor);
      return [];
    },
  },
};
try {
  class FakeFontMap {
    style = {
      glyphs: "https://tiles.example.test/fonts/{fontstack}/{range}.pbf",
      layers: [
        { id: "place-regular", type: "symbol", layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"] } },
        { id: "place-bold", type: "symbol", layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold", "Noto Sans Regular"] } },
        { id: "poi-icon", type: "symbol", layout: { "icon-image": "poi" } },
        { id: "road-line", type: "line", layout: {} },
      ],
    };
    getStyle() { return this.style; }
    getGlyphs() { return this.style.glyphs; }
    setGlyphs(value) { this.style.glyphs = value; }
    getLayoutProperty(id, property) { return this.style.layers.find((layer) => layer.id === id)?.layout?.[property]; }
    setLayoutProperty(id, property, value) {
      const layer = this.style.layers.find((item) => item.id === id);
      layer.layout = { ...layer.layout, [property]: value };
    }
    triggerRepaint() { this.repainted = true; }
  }
  const fontMap = new FakeFontMap();
  await applyVazirmatnMapFonts(fontMap);
  assert.equal(fontMap.getGlyphs(), null, "remote glyph endpoint is disabled for local font rendering");
  assert.deepEqual(fontMap.getLayoutProperty("place-regular", "text-font"), [VAZIRMATN_MAP_FONTS.regular]);
  assert.deepEqual(fontMap.getLayoutProperty("place-bold", "text-font"), [VAZIRMATN_MAP_FONTS.bold, VAZIRMATN_MAP_FONTS.regular]);
  assert.equal(fontMap.getLayoutProperty("poi-icon", "text-font"), undefined, "icon-only symbol layer stays untouched");
  assert.equal(fontMap.getLayoutProperty("road-line", "text-font"), undefined, "non-symbol layer stays untouched");
  assert.equal(fontMap.repainted, true);
  assert.equal(requestedMapFonts.length, 5, "all local Vazirmatn weights are preloaded");
} finally {
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
}

// ── Provider configuration: documented OpenFreeMap styles ─────────────
assert.deepEqual(Object.values(OPENFREEMAP_STYLE_URLS).sort(), [
  "https://tiles.openfreemap.org/styles/bright",
  "https://tiles.openfreemap.org/styles/dark",
  "https://tiles.openfreemap.org/styles/liberty",
  "https://tiles.openfreemap.org/styles/positron",
]);
assert.equal(MAP_DEFAULT_LIGHT_STYLE, OPENFREEMAP_STYLE_URLS.bright);
assert.equal(MAP_DEFAULT_DARK_STYLE, OPENFREEMAP_STYLE_URLS.dark);

assert.equal(resolveStyleForTheme("light"), MAP_DEFAULT_LIGHT_STYLE);
assert.equal(resolveStyleForTheme("dark"), MAP_DEFAULT_DARK_STYLE);
assert.equal(resolveStyleForTheme("light", { lightStyleUrl: " https://self-hosted/style.json " }), "https://self-hosted/style.json");
assert.equal(resolveStyleForTheme("dark", { darkStyleUrl: "" }), MAP_DEFAULT_DARK_STYLE);

// ── Provider chain: keyless by construction, no fallback loops ────────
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

// ── Base-style changes preserve application-owned overlays ─────────
const previousStyle = {
  version: 8,
  sources: {
    basemap: { type: "vector", url: "https://example.test/tiles" },
    "vs-stays": { type: "geojson", data: { type: "FeatureCollection", features: [] } },
  },
  layers: [
    { id: "background", type: "background" },
    { id: "vs-circle-fill", type: "fill", source: "vs-circle-select" },
  ],
};
const nextStyle = {
  version: 8,
  sources: { replacement: { type: "vector", url: "https://example.test/new" } },
  layers: [{ id: "new-background", type: "background" }],
};
const mergedStyle = mergeMapStyleWithApplicationLayers(previousStyle, nextStyle);
assert.ok(mergedStyle.sources["vs-stays"], "VillaSento GeoJSON source must survive a basemap switch");
assert.ok(mergedStyle.layers.some((layer) => layer.id === "vs-circle-fill"), "circle overlay must survive a basemap switch");
assert.ok(mergedStyle.layers.some((layer) => layer.id === "new-background"), "replacement basemap layers must remain");

// ── Satellite overlay: idempotent setup, ordering, toggling and image recovery ──
class FakeImage {
  src = "";
  async decode() {}
}
class FakeSatelliteMap {
  sources = new Map();
  layers = [{ id: "background", type: "background" }, { id: "vs-stays-pin", type: "symbol" }];
  images = new Map();
  glyphs = null;
  failSourceId = null;
  getSource(id) { return this.sources.get(id); }
  addSource(id, source) {
    assert.equal(this.sources.has(id), false, `duplicate source: ${id}`);
    if (id === this.failSourceId) throw new Error("simulated optional vector source failure");
    this.sources.set(id, source);
  }
  getLayer(id) { return this.layers.find((layer) => layer.id === id); }
  addLayer(layer, beforeId) {
    assert.equal(Boolean(this.getLayer(layer.id)), false, `duplicate layer: ${layer.id}`);
    const index = beforeId ? this.layers.findIndex((item) => item.id === beforeId) : -1;
    if (index < 0) this.layers.push({ ...layer });
    else this.layers.splice(index, 0, { ...layer });
  }
  moveLayer(id, beforeId) {
    const index = this.layers.findIndex((layer) => layer.id === id);
    assert.notEqual(index, -1, `cannot move missing layer: ${id}`);
    const [layer] = this.layers.splice(index, 1);
    const beforeIndex = beforeId ? this.layers.findIndex((item) => item.id === beforeId) : -1;
    if (beforeIndex < 0) this.layers.push(layer);
    else this.layers.splice(beforeIndex, 0, layer);
  }
  getStyle() { return { glyphs: this.glyphs, layers: this.layers }; }
  setGlyphs(url) { this.glyphs = url; }
  hasImage(id) { return this.images.has(id); }
  addImage(id, image, options) {
    assert.equal(this.images.has(id), false, `duplicate image: ${id}`);
    this.images.set(id, { image, options });
  }
  setLayoutProperty(id, property, value) {
    const layer = this.getLayer(id);
    assert.ok(layer, `missing layer: ${id}`);
    layer.layout = { ...(layer.layout ?? {}), [property]: value };
  }
  triggerRepaint() {}
}

const originalImage = globalThis.Image;
globalThis.Image = FakeImage;
try {
  const satelliteMap = new FakeSatelliteMap();
  await setSatellite(satelliteMap, true);
  const expectedSatelliteLayers = [
    "vs-sat", "vs-sat-road", "vs-sat-road-name", "vs-sat-poi", "vs-sat-place",
  ];
  assert.equal(satelliteMap.sources.size, 2, "satellite imagery and OpenFreeMap labels sources are created once");
  assert.deepEqual(
    satelliteMap.layers.filter((layer) => expectedSatelliteLayers.includes(layer.id)).map((layer) => layer.id),
    expectedSatelliteLayers,
    "satellite raster is below roads and labels"
  );
  assert.equal(satelliteMap.layers.at(-1).id, "vs-stays-pin", "VillaSento pins remain above satellite imagery");
  assert.equal(satelliteMap.images.size, 5, "all satellite POI icons are registered");
  assert.equal(satelliteMap.glyphs, null, "satellite labels do not re-enable remote glyphs");
  assert.deepEqual(satelliteMap.getLayer("vs-sat-road-name").layout["text-font"], ["VazirmatnMapRegular"]);

  await setSatellite(satelliteMap, false);
  for (const id of expectedSatelliteLayers) {
    assert.equal(satelliteMap.getLayer(id).layout.visibility, "none", `${id} is hidden in map mode`);
  }

  // Runtime images can disappear after style replacement; enabling satellite restores them.
  satelliteMap.images.clear();
  await setSatellite(satelliteMap, true);
  assert.equal(satelliteMap.images.size, 5, "POI images are restored on reactivation");
  for (const id of expectedSatelliteLayers) {
    assert.equal(satelliteMap.getLayer(id).layout.visibility, "visible", `${id} is visible in satellite mode`);
  }
  assert.equal(satelliteMap.sources.size, 2, "re-enabling does not duplicate sources");

  // Concurrent activations must not create duplicate sources/layers or leave them hidden.
  const concurrentMap = new FakeSatelliteMap();
  await Promise.all([setSatellite(concurrentMap, true), setSatellite(concurrentMap, true)]);
  assert.equal(concurrentMap.sources.size, 2);
  assert.equal(concurrentMap.layers.filter((layer) => expectedSatelliteLayers.includes(layer.id)).length, 5);
  for (const id of expectedSatelliteLayers) {
    assert.equal(concurrentMap.getLayer(id).layout.visibility, "visible");
  }

  // Satellite imagery must still turn on when decorative images or optional
  // vector-label sources fail (for example because a remote asset is blocked).
  class BrokenImage {
    async decode() { throw new Error("simulated blocked data URI"); }
  }
  globalThis.Image = BrokenImage;
  const iconFailureMap = new FakeSatelliteMap();
  await assert.doesNotReject(() => setSatellite(iconFailureMap, true));
  assert.equal(iconFailureMap.getLayer("vs-sat").layout.visibility, "visible", "imagery remains visible when decorative icons fail");

  const labelsFailureMap = new FakeSatelliteMap();
  labelsFailureMap.failSourceId = "vs-sat-omt";
  await assert.doesNotReject(() => setSatellite(labelsFailureMap, true));
  assert.ok(labelsFailureMap.getSource("vs-sat"), "critical satellite imagery source is created");
  assert.equal(labelsFailureMap.getLayer("vs-sat").layout.visibility, "visible", "imagery remains visible when optional labels fail");
} finally {
  if (originalImage === undefined) delete globalThis.Image;
  else globalThis.Image = originalImage;
}



// ── Real-world circle bounds and distance ────────────────────────────
const circleBounds = circleToBounds(36.5214, 59.3925, 1000);
assert.ok(circleBounds);
assert.ok(circleBounds.minLat < 36.5214 && circleBounds.maxLat > 36.5214);
assert.ok(circleBounds.minLng < 59.3925 && circleBounds.maxLng > 59.3925);
assert.ok(distanceMeters(36.5214, 59.3925, 36.5214, 59.3925) < 0.01);
assert.ok(distanceMeters(36.5214, 59.3925, 36.53, 59.3925) > 900);
assert.equal(circleToBounds(36.5214, 59.3925, 0), null);
assert.equal(circleToBounds(36.5214, 59.3925, 100_001), null);

// ── GeoJSON validation ────────────────────────────────────────────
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

// ── Source-level wiring guards (CI without a browser) ─────────────────
const mapView = read("../src/components/site/MapView.tsx");
const stayMap = read("../src/components/site/StayMap.tsx");
const engine = read("../src/components/site/MapLibreMap.tsx");
const mapControls = read("../src/components/site/MapControls.tsx");
const satelliteSource = read("../src/lib/maps/satellite.ts");
const mapFontsSource = read("../src/lib/maps/map-fonts.ts");
const layoutSource = read("../src/app/layout.tsx");
const configRoute = read("../src/app/api/config/maps/route.ts");
const schema = read("../prisma/schema.prisma");
const bootstrap = read("../production-bootstrap.cjs");
const listingForm = read("../src/views/ListingForm.tsx");
const propertyView = read("../src/views/PropertyView.tsx");
const boundaryEditor = read("../src/components/site/MapBoundaryEditor.tsx");
const packageJson = JSON.parse(read("../package.json"));

assert.match(mapView, /from "@\/components\/site\/MapLibreMap"/);
assert.doesNotMatch(mapView, /NeshanMap/);
assert.match(stayMap, /from "@\/components\/site\/MapLibreMap"/);
assert.doesNotMatch(stayMap, /NeshanMap/);
assert.match(propertyView, /boundary=\{boundaryRing\}/);
assert.match(propertyView, /const boundaryCenter/);
assert.match(propertyView, /p\.boundaryAreaM2/);
assert.match(listingForm, /MapBoundaryEditor/);
assert.match(listingForm, /boundaryGeoJson: form\.boundaryGeoJson \?\? null/);
assert.match(listingForm, /form\.regionLat/);
assert.match(boundaryEditor, /nearestInsertionIndex/);
assert.match(boundaryEditor, /drawingRef\.current/);
assert.match(boundaryEditor, /appendOrderRef\.current/);
assert.match(boundaryEditor, /MAX_EDGE_INSERT_DISTANCE_PX/);
assert.match(boundaryEditor, /insertionIndex == null/);
assert.match(boundaryEditor, /appendOrder: appendOrderRef\.current/);
assert.match(boundaryEditor, /validateBoundaryPolygon/);
assert.match(boundaryEditor, /style\.load/);
assert.match(boundaryEditor, /showControls=\{false\}/);
assert.match(boundaryEditor, /mapLoadTimedOut/);
assert.match(boundaryEditor, /window\.setTimeout\(\(\) => setMapLoadTimedOut\(true\), 12000\)/);
assert.match(boundaryEditor, /role="status"/);
assert.match(boundaryEditor, /"line-dasharray": \[2, 1\.5\]/);
assert.match(mapView, /boundaryRing && boundaryRing\.length >= 3/);
assert.match(mapView, /function closeBoundaryRing\(ring: LngLatRing\)/);
assert.match(mapView, /coordinates: \[closedRing\]/);
assert.match(mapView, /"line-dasharray": \[2, 1\.5\]/);

// the engine must work with zero configuration: style candidates are probed
// (attemptCandidate — each tried at most once), the settings-driven provider
// order flows into buildProviderChain, and an inline raster candidate always
// terminates the chain
assert.match(engine, /fetchMapRuntimeConfig/);
assert.match(engine, /attemptCandidate/);
assert.match(engine, /preferredProvider: config\.activeProvider/);
assert.match(engine, /setRTLTextPlugin/);
assert.match(engine, /applyVazirmatnMapFonts/);
assert.match(engine, /style\.load/);
assert.match(mapFontsSource, /map\.setGlyphs\(null\)/);
assert.match(mapFontsSource, /VazirmatnMap/);
assert.match(layoutSource, /import "\.\/map-fonts\.css"/);
assert.match(satelliteSource, /VazirmatnMapRegular/);
assert.doesNotMatch(satelliteSource, /setGlyphs\(glyphsUrl\)/);
assert.ok(!engine.includes("chain.unshift(chain.pop()!)"), "the OSM raster fallback must not be promoted ahead of OpenFreeMap");
assert.ok(mapControls.includes("await applySatellite(map, next)"), "satellite state changes only after successful layer application");
assert.ok(mapControls.includes("disabled={!map || satelliteLoading}"), "prevent overlapping satellite toggle requests");
assert.ok(satelliteSource.includes("await loadIcons(map)"), "satellite POI icons are restored whenever labels are available");
assert.ok(satelliteSource.includes('map.setLayoutProperty("vs-sat", "visibility", "visible")'), "satellite imagery is activated before optional labels");
assert.ok(satelliteSource.includes("map.moveLayer(id, before)"), "satellite labels remain below VillaSento overlays");
assert.match(engine, /map=\{mapInstance\}/, "controls must receive a state-backed map instance");
assert.doesNotMatch(engine, /map=\{mapRef\.current\}/, "render must not read the mutable map ref");
assert.match(stayMap, /onCircleSelect\?: \(sel: CircleSelection \| null\)/);
assert.match(stayMap, /circleSelection\?: CircleSelection \| null/);
assert.match(stayMap, /touchstart/);
assert.match(stayMap, /data-count-band/);
assert.match(read("../src/server/services/stays.ts"), /distanceMeters\(p\.circle/);
assert.doesNotMatch(engine, /required|NESHAN_MAP_WEB_KEY/);

// /api/config/maps stays informational: settings-driven active provider (with
// env default), settings-sourced Neshan key and optional style overrides
assert.match(configRoute, /activeProvider: resolveActiveProvider/);
assert.match(configRoute, /getStoredSetting\("map\.activeProvider"\)/);
assert.match(configRoute, /MAP_ACTIVE_PROVIDER/);
assert.match(configRoute, /MAP_STYLE_LIGHT_URL/);
assert.match(configRoute, /MAP_STYLE_DARK_URL/);

// database safety: additive-only boundary columns + idempotent bootstrap
assert.match(schema, /boundaryGeoJson\s+String\?/);
assert.match(schema, /boundaryAreaM2\s+Float\?/);
assert.match(bootstrap, /ensurePropertyBoundarySchema/);
assert.match(bootstrap, /ADD COLUMN "boundaryGeoJson" TEXT/);

// dual-engine setup: maplibre-gl stays the keyless default engine; the Neshan
// SDK package (free) backs the settings-selectable Neshan engine via dynamic
// import — without a configured Web key the engine never touches it
assert.ok(packageJson.dependencies["@neshan-maps-platform/maplibre-sdk"]);
assert.equal(packageJson.dependencies.leaflet, undefined);
assert.equal(packageJson.dependencies["react-leaflet"], undefined);
assert.ok(packageJson.dependencies["maplibre-gl"]);

console.log("PASS: map provider config, GeoJSON validation, geodesic area and platform wiring.");
