import assert from "node:assert/strict";
import {
  ADMIN_REGION_PAGE_SIZE,
  adminRegionPageCount,
  filterAdminRegions,
  normalizeAdminRegionSearch,
  paginateAdminRegions,
} from "../src/lib/adminRegions.ts";

const rows = [
  { id: "razaviyeh", name: "رضویه", nameEn: "razaviyeh", altNames: "قلعه سیاه|رضویه قلعه سیاه", path: "خراسان رضوی › مشهد › رضویه" },
  { id: "santoo", name: "جاده سنتو", nameEn: "santoo-road", altNames: "محور سنتو", path: "خراسان رضوی › مشهد › جاده سنتو" },
  { id: "four-seasons", name: "چهارفصل", nameEn: "chahar-fasl", altNames: "", path: "خراسان رضوی › مشهد" },
];

assert.equal(normalizeAdminRegionSearch("  جاده\u200cسنتو  "), "جاده سنتو");
assert.deepEqual(filterAdminRegions(rows, "RAZAVIYEH").map((row) => row.id), ["razaviyeh"]);
assert.deepEqual(filterAdminRegions(rows, "قلعه سیاه").map((row) => row.id), ["razaviyeh"]);
assert.deepEqual(filterAdminRegions(rows, "مشهد › جاده").map((row) => row.id), ["santoo"]);
assert.equal(filterAdminRegions(rows, "  ").length, rows.length);

const many = Array.from({ length: 123 }, (_, index) => ({ id: String(index) }));
assert.equal(ADMIN_REGION_PAGE_SIZE, 50);
assert.equal(adminRegionPageCount(many.length), 3);
assert.deepEqual(paginateAdminRegions(many, 0).map((row) => row.id), many.slice(0, 50).map((row) => row.id));
assert.deepEqual(paginateAdminRegions(many, 1).map((row) => row.id), many.slice(50, 100).map((row) => row.id));
assert.deepEqual(paginateAdminRegions(many, 2).map((row) => row.id), many.slice(100).map((row) => row.id));
assert.equal(paginateAdminRegions(many, -10).length, 50);
assert.equal(paginateAdminRegions(many, 100).length, 0);

console.log("Admin regions filtering and pagination tests passed.");
