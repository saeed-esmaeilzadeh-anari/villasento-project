import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));
const file = resolve(root, "../src/data/iran-administrative-divisions.json");
const data = JSON.parse(readFileSync(file, "utf8"));

const expected = {
  provinces: 31,
  counties: 484,
  districts: 1193,
  cities: 1481,
  urbanZones: 191,
  ruralDistricts: 2777,
};
for (const [key, count] of Object.entries(expected)) {
  assert.equal(data[key].length, count, key + " record count");
  assert.equal(new Set(data[key].map((row) => row.id)).size, count, key + " IDs must be unique");
}
assert.equal(
  Object.values(expected).reduce((sum, value) => sum + value, 0),
  6157,
  "National hierarchy total"
);

const provinceIds = new Set(data.provinces.map((row) => row.id));
const countyById = new Map(data.counties.map((row) => [row.id, row]));
const districtById = new Map(data.districts.map((row) => [row.id, row]));
const cityById = new Map(data.cities.map((row) => [row.id, row]));

for (const row of data.provinces) {
  assert.ok(row.name && row.slug);
  if (row.lat != null || row.lng != null) {
    assert.ok(Number.isFinite(row.lat) && Number.isFinite(row.lng));
    assert.ok(data.metadata.coordinateAttribution.includes("GeoNames"));
  }
}
for (const row of data.counties) {
  assert.ok(provinceIds.has(row.provinceId), "County parent missing: " + row.name);
  if (row.lat != null || row.lng != null) {
    assert.ok(Number.isFinite(row.lat) && Number.isFinite(row.lng));
    assert.ok(data.metadata.coordinateAttribution.includes("GeoNames"));
  }
}
for (const row of data.districts) {
  assert.ok(countyById.has(row.countyId), "District county missing: " + row.name);
  assert.equal(countyById.get(row.countyId).provinceId, row.provinceId);
}
for (const row of data.cities) {
  assert.ok(districtById.has(row.districtId), "City district missing: " + row.name);
  assert.ok(countyById.has(row.countyId), "City county missing: " + row.name);
  assert.equal(districtById.get(row.districtId).countyId, row.countyId);
}
for (const row of data.urbanZones) {
  assert.ok(cityById.has(row.cityId), "Urban zone city missing: " + row.name);
  assert.equal(cityById.get(row.cityId).districtId, row.districtId);
}
for (const row of data.ruralDistricts) {
  assert.ok(districtById.has(row.districtId), "Rural district parent missing: " + row.name);
  assert.equal(districtById.get(row.districtId).countyId, row.countyId);
}
const razavi = data.provinces.find((row) => row.name === "خراسان رضوی");
assert.ok(razavi, "Razavi Khorasan must be present");
const mashhad = data.counties.find((row) => row.provinceId === razavi.id && row.name === "مشهد");
assert.ok(mashhad, "Mashhad county must be present");
assert.ok(data.metadata.administrativeLicense === "GPL-3.0");
assert.ok(data.metadata.coordinateLicense === "CC BY 4.0");
console.log("Iran region tests passed: 6,157 admin records, all hierarchy references and available coordinates verified.");
