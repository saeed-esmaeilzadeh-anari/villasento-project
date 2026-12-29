import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * تست‌های بازطراحی «اجاره روزانه ویلا» مطابق jajiga.com/s/cottage:
 * ۱) بررسی ساختاری سورس (قرارداد تست‌های همین ریپو)
 * ۲) تست واقعی منطق خالص stayJajiga.ts با داده نمونه (باندل esbuild)
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const read = (p) => readFile(path.join(root, p), "utf8");
const [stayResults, stayCard, stayMap, stayFilters, pkg] = await Promise.all([
  read("src/views/StayResultsView.tsx"),
  read("src/components/site/StayCard.tsx"),
  read("src/components/site/StayMap.tsx"),
  read("src/components/site/StayFilters.tsx"),
  read("package.json"),
]);

function check(condition, message) {
  assert.ok(condition, message);
  console.log("✓ " + message);
}

// ───────────── ۱) ساختار ویو نتایج (سبک ججیگا) ─────────────

check(stayResults.includes("منو اصلی") && stayResults.includes('href="/stay"'), "breadcrumb «منو اصلی / اجاره روزانه ویلا / مقصد» exists");
check(stayResults.includes("اجاره روزانه ویلا و باغ‌ویلا") && stayResults.includes("ثبت یا مدیریت اقامتگاه"), "existing baselines preserved (h1 + host CTA)");
check(stayResults.includes("<StaySearchHeader") && stayResults.includes("<StayFilters") && stayResults.includes("<StayMap"), "destination, filters and map components remain wired");
check(stayResults.includes("useInfiniteQuery") && stayResults.includes("fetchNextPage") && stayResults.includes("بیشتر"), "jajiga-style load-more («بیشتر») via infinite query");
check(stayResults.includes("StayCardGrid") && stayResults.includes("xl:grid-cols-3"), "3-column grid of vertical jajiga cards");
check(stayResults.includes("StayFiltersPanelButton") && stayResults.includes("فیلتر"), "«N فیلتر» side-panel button wired");
check(stayResults.includes("activeStayChips") && stayResults.includes("removeChip") && stayResults.includes("حذف همه"), "active filter chips with per-chip × removal");
check(stayResults.includes("stayPriceRange") && stayResults.includes("واحد از") && stayResults.includes("shortMoney"), "jajiga H1 shows real unit count and price range");
check(stayResults.includes("اقامتگاه از") && stayResults.includes("money(priceRange.min)"), "count line «N اقامتگاه از X تومان»");
check(stayResults.includes("جستجوهای مرتبط") && stayResults.includes("buildRelatedSearches"), "related searches section with real counts");
check(stayResults.includes("POPULAR_AMENITY_KEYS") && stayResults.includes("STAY_TYPES_FA"), "quick chips for types and popular amenities");

// ───────────── ۲) کارت عمودی ججیگا ─────────────

check(stayCard.includes("export function StayCardGrid") && stayCard.includes("aspect-[4/3]"), "vertical jajiga card (StayCardGrid) with 4:3 image");
check(stayCard.includes("stayCapacityLine") && stayCard.includes("مهمان |"), "capacity line «N مهمان | N اتاق | N سرویس بهداشتی»");
check(stayCard.includes("هر شب از") && stayCard.includes("<s"), "nightly price with strikethrough when a real discount applies");
check(stayCard.includes("stayDiscountPct") && stayCard.includes("٪ تخفیف"), "real discount badge (no invented numbers)");
check(stayCard.includes("ویژه") && stayCard.includes("رزرو فوری") && stayCard.includes("isFeatured") && stayCard.includes("instantBooking"), "featured/instant badges come from real data");
check(stayCard.includes("toggleFavorite") && stayCard.includes("share") && stayCard.includes("useStayCardActions"), "heart + share buttons shared between card variants");
check(stayCard.includes("export function StayCardGridSkeleton"), "grid skeleton exists");
check(stayCard.includes("export function StayCard(") && stayCard.includes("export function StayPriceTag"), "original horizontal card exports unchanged");

// ───────────── ۳) نقشه ─────────────

check(stayMap.includes("zoomIn") && stayMap.includes("zoomOut") && stayMap.includes("بزرگ‌نمایی نقشه") && stayMap.includes("کوچک‌نمایی نقشه"), "map zoom +/− buttons (jajiga)");
check(stayMap.includes("fitAllPins") && stayMap.includes("fitBounds") && stayMap.includes("نمایش همه اقامتگاه‌ها روی نقشه"), "«N اقامتگاه» pill is a clickable fit-to-pins button (jajiga)");

// ───────────── ۴) پنل فیلتر ─────────────

check(stayFilters.includes("export function StayFiltersPanelButton") && stayFilters.includes('side="right"'), "jajiga-style side filter sheet");
check(stayFilters.includes("export function StayFilterPanelContent") && stayFilters.includes("مشاهده نتایج با"), "shared full filter panel with apply button");
check(stayFilters.includes("export function StayFilters(") && stayFilters.includes("export const STAY_FILTERS_EMPTY") && stayFilters.includes("export function activeFilterCount"), "existing StayFilters exports unchanged");

// ───────────── ۵) اسکریپت تست ثبت شده ─────────────

check(JSON.parse(pkg).scripts["test:stay-jajiga"] === "node scripts/test-stay-results-jajiga.mjs", "test:stay-jajiga script registered in package.json");

// ───────────── ۶) منطق خالص stayJajiga — اجرای واقعی با داده نمونه ─────────────

const outDir = path.join(root, ".test-bundle");
execSync(
  `npx -y esbuild src/lib/stayJajiga.ts --bundle --platform=node --format=esm --alias:@=./src --outfile=.test-bundle/stayJajiga.mjs`,
  { cwd: root, stdio: "pipe" }
);
const { effectiveNightly, stayDiscountPct, stayPriceRange, stayCapacityLine, activeStayChips, buildRelatedSearches } =
  await import(path.join(outDir, "stayJajiga.mjs"));

// نمونه اقامتگاه‌ها (داده واقعی‌نما — مثل ردیف‌های API)
const base = (over) => ({
  id: "p1", code: "VS-1", slug: "villa-1", title: "کلبه چوبی پارک جنگلی", type: "VILLA", typeLabel: "ویلا",
  city: "مشهد", province: "خراسان رضوی", area: null, region: null, locationLabel: "جاده سنتو، چهارفصل", address: "",
  lat: 36.5, lng: 59.4, basePrice: 750000, weekendPrice: 850000, cleaningFee: 0, deposit: 0,
  bedrooms: 3, bathrooms: 1, capacity: 8, beds: 4, minNights: 1,
  instantBooking: true, ratingAvg: 4.8, reviewCount: 17, viewCount: 10, isFeatured: true,
  image: "/x.jpg", imageCount: 6, amenities: [{ key: "pool", name: "استخر", icon: "Waves" }], stay: null,
  ...over,
});

// قیمت مؤثر
assert.equal(effectiveNightly(base({ basePrice: 750000 })), 750000, "effectiveNightly falls back to base price");
assert.equal(effectiveNightly(base({ stay: { nights: 3, baseAmount: 2025000, nightly: [], cleaningFee: 0, deposit: 0, totalAmount: 2025000 } })), 675000, "effectiveNightly uses real stay average");
console.log("✓ effectiveNightly: base 750,000 → ۷۵۰,۰۰۰ / with 3-night total 2,025,000 → 675,000 per night");

// تخفیف واقعی
assert.equal(stayDiscountPct(base({})), 0, "no dates → no invented discount");
assert.equal(stayDiscountPct(base({ basePrice: 750000, stay: { nights: 3, baseAmount: 2025000 } })), 10, "real discount pct = 10٪ when stay avg < base");
assert.equal(stayDiscountPct(base({ basePrice: 500000, stay: { nights: 2, baseAmount: 1800000 } })), 0, "no discount when stay avg ≥ base");
console.log("✓ stayDiscountPct: only real discounts (10٪ for 750,000 → 675,000 nights)");

// بازه قیمت (نمونه‌های واقعی در لیست)
const range = stayPriceRange([
  base({ basePrice: 750000 }),
  base({ id: "p2", basePrice: 2500000 }),
  base({ id: "p3", basePrice: 0 }), // بدون قیمت → کنار گذاشته می‌شود
  base({ id: "p4", basePrice: 1200000, stay: { nights: 2, baseAmount: 2000000 } }),
]);
assert.deepEqual(range, { min: 750000, max: 2500000 }, "price range over displayed items");
console.log("✓ stayPriceRange: samples [750k, 2.5M, 0, 1M-avg] → ۷۵۰,۰۰۰ تا ۲,۵۰۰,۰۰۰");

// خط ظرفیت ججیگا
assert.equal(stayCapacityLine({ capacity: 8, bedrooms: 3, bathrooms: 1 }), "۸ مهمان | ۳ اتاق | ۱ سرویس بهداشتی");
console.log("✓ stayCapacityLine: «۸ مهمان | ۳ اتاق | ۱ سرویس بهداشتی»");

// چیپ‌های فعال
const chips = activeStayChips({
  filters: { types: ["VILLA", "GARDEN_VILLA"], bedrooms: 2, minPrice: 500000, maxPrice: 3000000, amenities: ["pool"], rating: 4, instant: true },
  datesLabel: "۳ دی تا ۶ دی",
  guestsTotal: 8,
  regionName: "تالش",
  amenityNames: new Map([["pool", "استخر"]]),
});
const keys = chips.map((c) => c.key);
assert.deepEqual(keys, ["destination", "dates", "guests", "price", "type:VILLA", "type:GARDEN_VILLA", "bedrooms", "amenity:pool", "rating", "instant"], "chip model covers every active filter");
assert.equal(chips.find((c) => c.key === "amenity:pool").label, "استخر", "amenity chips use real DB names");
assert.deepEqual(chips.find((c) => c.key === "type:VILLA").patch, { types: ["GARDEN_VILLA"] }, "removing one type keeps the other");
assert.equal(chips.find((c) => c.key === "dates").clearDates, true, "dates chip clears dates");
console.log("✓ activeStayChips: 10 chips with correct removal patches");

// جستجوهای مرتبط با تعداد واقعی
const related = buildRelatedSearches({
  placeName: "تالش",
  regions: [
    { name: "تالش", nameEn: "talesh", isActive: true, count: 0, totalCount: 96, children: [] },
    { name: "فومن", nameEn: "fuman", isActive: true, count: 51, totalCount: 0, children: [] },
    { name: "غیرفعال", nameEn: "off", isActive: false, count: 99, totalCount: 0, children: [] },
  ],
  amenities: [{ key: "pool", name: "استخر" }, { key: "bbq", name: "باربیکیو" }],
});
const regionHit = related.find((r) => r.href === "/stay/fuman");
assert.ok(regionHit && regionHit.count === 51, "related regions carry real counts");
assert.ok(!related.some((r) => r.href === "/stay/talesh"), "current place excluded from related searches");
assert.ok(!related.some((r) => r.href === "/stay/off"), "inactive regions excluded");
assert.ok(related.some((r) => r.label === "اجاره ویلا" && r.href === "/stay?types=VILLA"), "real type links");
assert.ok(related.some((r) => r.label === "اجاره ویلا با استخر" && r.href === "/stay?amenities=pool"), "real amenity links");
console.log("✓ buildRelatedSearches: regions with real counts + types + amenities");

console.log("\nهمه تست‌های «اجاره روزانه ویلا» (سبک ججیگا) پاس شدند. ✓");
