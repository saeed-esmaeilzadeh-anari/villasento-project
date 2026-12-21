/**
 * Map provider settings regression tests — the administrator-configurable
 * provider preference (نشان / OpenFreeMap / OSM raster) end-to-end:
 *
 * 1. normalizeProviderPreference — accepts only the documented values.
 * 2. buildProviderChain — the preferred provider moves to the FRONT of the
 *    chain, every other provider stays as automatic fallback, the chain never
 *    contains a candidate that cannot authenticate (Neshan without a key),
 *    and no provider ever appears twice.
 * 3. SystemSetting wiring — the map.* keys exist in SETTING_DEFAULTS so
 *    Admin.updateSettings persists them (that guard only stores known keys).
 * 4. GET /api/config/maps — real route handler against the real SQLite DB:
 *    defaults without rows, precedence of admin rows over env vars over
 *    engine defaults, invalid values degrade to "auto".
 *
 * Pure node — no browser, no network. Run: npm run test:map-provider-settings
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

process.env.DATABASE_URL ||= "file:../db/custom.db";

const { normalizeProviderPreference, buildProviderChain, MAP_PROVIDER_PREFERENCES } =
  await import("../src/lib/maps/map-provider.ts");
const { GET: mapConfigGET } = await import("../src/app/api/config/maps/route.ts");
const { db } = await import("../src/lib/db.ts");

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const providersOf = (chain) => chain.map((c) => c.provider);

// ── 1. normalizeProviderPreference ──────────────────────────────────────────
assert.deepEqual([...MAP_PROVIDER_PREFERENCES], ["auto", "openfreemap", "neshan", "osm-raster"]);
for (const value of MAP_PROVIDER_PREFERENCES) assert.equal(normalizeProviderPreference(value), value);
assert.equal(normalizeProviderPreference("  NESHAN  "), "neshan");
assert.equal(normalizeProviderPreference("OpenFreeMap"), "openfreemap");
assert.equal(normalizeProviderPreference("google-maps"), "auto");
assert.equal(normalizeProviderPreference(""), "auto");
assert.equal(normalizeProviderPreference(null), "auto");
assert.equal(normalizeProviderPreference(undefined), "auto");
assert.equal(normalizeProviderPreference(42), "auto");
assert.equal(normalizeProviderPreference({ provider: "neshan" }), "auto");

// ── 2. buildProviderChain — ordering ────────────────────────────────────────
const base = { theme: "light" };

// auto, no key → OpenFreeMap first, OSM raster last, no Neshan candidate
assert.deepEqual(providersOf(buildProviderChain(base)), ["openfreemap", "osm-raster"]);

// auto + key → documented default order
assert.deepEqual(
  providersOf(buildProviderChain({ ...base, neshanMapKey: "web.key" })),
  ["openfreemap", "neshan", "osm-raster"]
);

// preferred Neshan + key → Neshan FIRST, others stay as fallback
assert.deepEqual(
  providersOf(buildProviderChain({ ...base, neshanMapKey: "web.key", preferredProvider: "neshan" })),
  ["neshan", "openfreemap", "osm-raster"]
);

// preferred Neshan WITHOUT key → no dead candidate, falls to OpenFreeMap
assert.deepEqual(
  providersOf(buildProviderChain({ ...base, preferredProvider: "neshan" })),
  ["openfreemap", "osm-raster"]
);

// preferred OpenFreeMap keeps the default order even with a key
assert.deepEqual(
  providersOf(buildProviderChain({ ...base, neshanMapKey: "web.key", preferredProvider: "openfreemap" })),
  ["openfreemap", "neshan", "osm-raster"]
);

// preferred OSM raster → explicit admin choice wins, vector providers follow
assert.deepEqual(
  providersOf(buildProviderChain({ ...base, neshanMapKey: "web.key", preferredProvider: "osm-raster" })),
  ["osm-raster", "openfreemap", "neshan"]
);

// garbage preference degrades to auto
assert.deepEqual(
  providersOf(buildProviderChain({ ...base, neshanMapKey: "web.key", preferredProvider: "google" })),
  ["openfreemap", "neshan", "osm-raster"]
);

// no provider ever appears twice; OSM raster is always present
for (const preferred of ["auto", "openfreemap", "neshan", "osm-raster", "junk"]) {
  for (const key of [undefined, "web.key"]) {
    const chain = buildProviderChain({ ...base, neshanMapKey: key, preferredProvider: preferred });
    const list = providersOf(chain);
    assert.equal(new Set(list).size, list.length, `unique providers (${preferred})`);
    assert.ok(list.includes("osm-raster"), "OSM safety net always present");
  }
}

// dark theme switches the Neshan style; style overrides are honored
const darkChain = buildProviderChain({ theme: "dark", neshanMapKey: "k", preferredProvider: "neshan" });
assert.equal(darkChain[0].styleUrl, "https://static.neshan.org/sdk/maplibre/styles/dark.json");
assert.equal(darkChain[0].provider, "neshan");
const overridden = buildProviderChain({ ...base, lightStyleUrl: "https://example.com/style.json" });
assert.equal(overridden[0].styleUrl, "https://example.com/style.json");

// ── 3. SETTING_DEFAULTS wiring (Admin.updateSettings only persists these) ───
const settingsSource = read("../src/server/settings.ts");
for (const key of ["map.provider", "map.neshanKey", "map.lightStyleUrl", "map.darkStyleUrl", "map.rtlPluginUrl", "map.centerLat", "map.centerLng", "map.zoom"]) {
  assert.match(settingsSource, new RegExp(`"${key.replace(/\./g, "\\.")}"\\s*:`), `SETTING_DEFAULTS declares ${key}`);
}
assert.match(settingsSource, /"map\.provider":\s*"auto"/);
// the admin service must keep persisting whitelisted keys (the guard that
// makes the new map.* rows saveable from the dashboard)
const adminSource = read("../src/server/services/admin.ts");
assert.match(adminSource, /k in SETTING_DEFAULTS/);

// ── 4. GET /api/config/maps — real handler, real DB ─────────────────────────
async function getJson() {
  const res = await mapConfigGET();
  assert.ok(res instanceof Response);
  assert.equal(res.status, 200);
  return res.json();
}
const key = (k) => ({ key: k, value: "x" });
const upsertRows = async (rows) => {
  for (const { key: k, value: v } of rows) {
    await db.systemSetting.upsert({ where: { key: k }, create: { key: k, value: v }, update: { value: v } });
  }
};
const deleteRows = async (keys) => {
  await db.systemSetting.deleteMany({ where: { key: { in: keys } } });
};

const touched = ["map.provider", "map.neshanKey", "map.lightStyleUrl", "map.darkStyleUrl"];
try {
  // defaults (no admin rows): auto provider, engine defaults, no key
  await deleteRows(touched);
  let cfg = await getJson();
  assert.equal(cfg.provider, "auto");
  assert.equal(cfg.lightStyleUrl, "https://tiles.openfreemap.org/styles/positron");
  assert.equal(cfg.darkStyleUrl, "https://tiles.openfreemap.org/styles/dark");
  assert.equal(cfg.neshanMapKey, "");
  // viewport fields are always serialization-safe: null or a finite number
  assert.ok(cfg.centerLat === null || Number.isFinite(cfg.centerLat), "centerLat null|finite");
  assert.ok(cfg.centerLng === null || Number.isFinite(cfg.centerLng), "centerLng null|finite");
  assert.ok(cfg.zoom === null || cfg.zoom > 0, "zoom null|positive");

  // env key fallback works while no admin row exists
  process.env.NESHAN_MAP_WEB_KEY = "web.env-key";
  cfg = await getJson();
  assert.equal(cfg.neshanMapKey, "web.env-key");
  delete process.env.NESHAN_MAP_WEB_KEY;

  // admin row wins over env for the key…
  process.env.NESHAN_MAP_WEB_KEY = "web.env-key";
  await upsertRows([key("map.neshanKey")]);
  cfg = await getJson();
  assert.equal(cfg.neshanMapKey, "x");
  delete process.env.NESHAN_MAP_WEB_KEY;

  // …and the provider preference flows through verbatim
  await upsertRows([{ key: "map.provider", value: "neshan" }]);
  cfg = await getJson();
  assert.equal(cfg.provider, "neshan");

  // invalid stored values degrade to "auto" instead of breaking the map
  await upsertRows([{ key: "map.provider", value: "google" }]);
  cfg = await getJson();
  assert.equal(cfg.provider, "auto");

  // style overrides from the dashboard reach the endpoint
  await upsertRows([{ key: "map.lightStyleUrl", value: "https://tiles.example.ir/light.json" }]);
  cfg = await getJson();
  assert.equal(cfg.lightStyleUrl, "https://tiles.example.ir/light.json");
} finally {
  await deleteRows(touched).catch(() => {});
  delete process.env.NESHAN_MAP_WEB_KEY;
  await db.$disconnect().catch(() => {});
}

console.log("test-map-provider-settings: all assertions passed");
