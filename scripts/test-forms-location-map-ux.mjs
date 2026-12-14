import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  caretAfterDigitCount,
  formatCurrencyDigits,
  isValidTime24Hour,
  normalizeNumericDigits,
  normalizeTimeInput,
  toPersianDigits,
} from "../src/lib/form-input-formatting.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

// Numeric formatting behavior: Persian, Arabic and Latin digits normalize to one
// canonical number; presentation is localized only at the UI boundary.
assert.equal(normalizeNumericDigits("۱۲۳,٤۵۶ ٧٨٩"), "123456789");
assert.equal(formatCurrencyDigits("1000000"), "۱,۰۰۰,۰۰۰");
assert.equal(formatCurrencyDigits("12500000"), "۱۲,۵۰۰,۰۰۰");
assert.equal(formatCurrencyDigits("250000000"), "۲۵۰,۰۰۰,۰۰۰");
assert.equal(formatCurrencyDigits("1,200,000,000"), "۱,۲۰۰,۰۰۰,۰۰۰");
assert.equal(formatCurrencyDigits("12a3.4"), "۱,۲۳۴");
assert.equal(caretAfterDigitCount("۱۲,۳۴۵", 3), 4);
assert.equal(toPersianDigits("14:30"), "۱۴:۳۰");

// Time input accepts both localized numeral sets but persists canonical HH:mm.
assert.equal(normalizeTimeInput("۱۴:٣٠"), "14:30");
assert.equal(normalizeTimeInput("23:00"), "23:00");
assert.equal(isValidTime24Hour("00:00"), true);
assert.equal(isValidTime24Hour("23:30"), true);
assert.equal(isValidTime24Hour("23:59"), true);
assert.equal(isValidTime24Hour("14:30"), true);
assert.equal(isValidTime24Hour("24:00"), false);
assert.equal(isValidTime24Hour("12:60"), false);
assert.equal(isValidTime24Hour("9:00"), false);

// Source-level integration guards cover the cross-cutting contracts that require
// the application, Prisma and browser runtime to be present in CI.
const regions = read("../src/server/services/regions.ts");
const regionsRoute = read("../src/app/api/regions/route.ts");
const regionCombobox = read("../src/components/site/RegionCombobox.tsx");
assert.match(regions, /provinceId\?: string/);
assert.match(regions, /cityId\?: string/);
assert.match(regions, /parentId\?: string/);
assert.match(regions, /type\?: string\[\]/);
assert.match(regionsRoute, /sp\.get\("provinceId"\)/);
assert.match(regionsRoute, /sp\.get\("cityId"\)/);
assert.match(regionsRoute, /sp\.get\("parentId"\)/);
assert.match(regionsRoute, /sp\.get\("type"\)/);
assert.match(regionCombobox, /queryKey: \["regions-search", searchParams\]/);

const hostView = read("../src/views/HostStaysView.tsx");
const listingView = read("../src/views/ListingForm.tsx");
const hostService = read("../src/server/services/hostStays.ts");
const listingService = read("../src/server/services/properties.ts");
assert.match(hostView, /villasento:host-stay-draft:v1/);
assert.match(hostView, /HOST_STAY_DRAFT_TTL_MS/);
assert.match(hostView, /const closeStayForm = \(\) => \{[\s\S]*?persistHostStayDraft\(\);[\s\S]*?setFormOpen\(false\);[\s\S]*?\};/);
const closeHostForm = hostView.slice(hostView.indexOf("const closeStayForm"), hostView.indexOf("const discardStayDraft"));
assert.doesNotMatch(closeHostForm, /deleteUpload\s*\(/, "closing the host form must not delete uploaded media");
assert.match(hostView, /type="CITY"/);
assert.match(hostView, /ابتدا استان اقامتگاه را انتخاب کنید/);
assert.match(hostView, /ابتدا شهر مربوط به استان را انتخاب کنید/);
assert.match(hostService, /hasRealCityInPath/);
assert.match(hostService, /منطقه انتخاب‌شده در استان دیگری قرار دارد/);
assert.match(hostService, /منطقه انتخاب‌شده به شهر انتخابی متصل نیست/);
assert.match(hostView, /<CurrencyInput value=\{calendarPrice\}/);
assert.match(hostView, /provinceId=\{form\.provinceRegionId/);
assert.match(listingView, /LISTING_DRAFT_TTL_MS/);
assert.match(listingView, /discardLocalDraft/);
assert.match(listingView, /cityRegionId: form\.cityRegionId/);
assert.match(hostService, /input\.cityRegionId/);
assert.match(hostService, /شهر انتخاب‌شده متعلق به استان انتخاب‌شده/);
assert.match(listingService, /input\.cityRegionId/);
assert.match(listingService, /locationHierarchyChanged/);
assert.match(listingService, /input\.provinceRegionId !== undefined \|\| input\.cityRegionId !== undefined/);
assert.match(listingService, /locationHierarchyChanged \? undefined/);
assert.match(listingView, /regionId: form\.regionId,/);
assert.match(listingView, /cityRegionId: form\.cityRegionId,/);
assert.match(listingService, /زیرمجموعه شهر انتخاب‌شده/);
assert.match(listingService, /hasRealCityInPath/);
assert.match(listingService, /منطقه انتخاب‌شده در استان دیگری قرار دارد/);
assert.match(listingService, /منطقه انتخاب‌شده به شهر انتخابی متصل نیست/);

const currencyInput = read("../src/components/site/CurrencyInput.tsx");
const timePicker = read("../src/components/site/PersianTimePicker.tsx");
assert.match(currencyInput, /inputMode="numeric"/);
assert.match(currencyInput, /setSelectionRange/);
assert.match(timePicker, /isValidTime24Hour/);
assert.match(timePicker, /HH:mm/);
assert.doesNotMatch(timePicker, /AM|PM/);

const uploadRoute = read("../src/app/api/upload/route.ts");
assert.match(uploadRoute, /tourUrl: \{ contains: url \}/);
assert.match(uploadRoute, /referencingVideo \\|\\| referencingImage \\|\\| referencingTour/);

const mapView = read("../src/components/site/MapView.tsx");
const stayCard = read("../src/components/site/StayCard.tsx");
assert.match(mapView, /selectedOverlayRef/);
assert.match(mapView, /makePopupContent\(pin, style\.color\)/);
assert.match(stayCard, /onFocusCapture/);
assert.match(stayCard, /onTouchStart/);

const detailView = read("../src/views/StayDetailView.tsx");
const calendar = read("../src/components/site/JalaliRangeCalendar.tsx");
assert.match(detailView, /JalaliRangeCalendar/);
assert.match(detailView, /availability/);
assert.match(detailView, /galleryTouchStartX/);
assert.match(detailView, /ArrowLeft/);
assert.match(detailView, /mapOpen/);
assert.match(calendar, /پاک کردن بازه انتخابی/);

console.log("Forms, location hierarchy, drafts, map and stay-detail regression tests passed.");
