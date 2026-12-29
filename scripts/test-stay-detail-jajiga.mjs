import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * تست‌های بازسازی صفحه جزئیات اقامتگاه مطابق jajiga.com/room/3221275:
 * ۱) بررسی ساختاری سورس (قرارداد تست‌های همین ریپو)
 * ۲) تست واقعی منطق خالص stayDetailJajiga.ts با داده نمونه (باندل esbuild)
 * ۳) سرویس: bookingsCount/hostStays فقط از ردیف‌های واقعی دیتابیس
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const read = (p) => readFile(path.join(root, p), "utf8");
const [detailView, detailLib, stayService, apiLib, pkg] = await Promise.all([
  read("src/views/StayDetailView.tsx"),
  read("src/lib/stayDetailJajiga.ts"),
  read("src/server/services/stays.ts"),
  read("src/lib/api.ts"),
  read("package.json"),
]);

function check(condition, message) {
  assert.ok(condition, message);
  console.log("✓ " + message);
}

// ───────────── ۱) تب‌های چسبان و عنوان (سبک ججیگا) ─────────────

check(detailLib.includes("STAY_SECTION_TABS") && detailLib.includes("تصاویر") && detailLib.includes("مشخصات") && detailLib.includes("نرخ") && detailLib.includes("نقشه") && detailLib.includes("نظرات") && detailLib.includes("میزبان"), "sticky section tabs (تصاویر/مشخصات/نرخ/نقشه/نظرات/میزبان) defined in pure module");
check(detailView.includes("StaySectionTabs") && detailView.includes("IntersectionObserver"), "sticky tab bar wired with scroll-spy (IntersectionObserver)");
check(detailView.includes("scrollToSection") && detailView.includes("scroll-mt-28"), "tab jumps scroll to real section anchors");
check(detailView.includes('id="gallery"') && detailView.includes('id="specs"') && detailView.includes('id="calendar"') && detailView.includes('id="map"') && detailView.includes('id="reviews"') && detailView.includes('id="host"'), "all six tab target sections exist with ids");

// عنوان: امتیاز + رزرو موفق + کد قابل کپی
check(detailView.includes("stayTrustLine") && detailView.includes("رزرو موفق"), "trust line «N رزرو موفق» from real confirmed bookings");
check(detailView.includes("کپی شد") && detailView.includes("copyCode") && detailView.includes("navigator.clipboard.writeText(d.code)"), "listing code copy button with «کپی شد» feedback");
check(detailView.includes("پرش به بخش نظرات"), "rating chip jumps to reviews section");

// ───────────── ۲) گالری با اکشن شناور ─────────────

check(detailView.includes("اکشن شناور") && detailView.includes("onToggleFav") && detailView.includes("onShare"), "floating share/heart buttons over the gallery (jajiga)");
check(detailView.includes("مشاهده همه") && detailView.includes("images.length"), "«مشاهده همه N تصویر» pill with real count");

// ───────────── ۳) مشخصات / فضای خواب / امکانات / ویژگی‌ها ─────────────

check(detailLib.includes("staySpecRows") && detailLib.includes("اتاق‌خواب") && detailLib.includes("دست رختخواب") && detailLib.includes("زیربنا") && detailLib.includes("زمین و محوطه"), "spec rows: type, region, capacity, bedrooms+bedding, build/land area (real fields only)");
check(detailLib.includes("regionTypeLabel") && detailLib.includes("منطقه روستایی"), "region type label like jajiga «منطقه روستایی»");
check(detailLib.includes("stayFeatureChips") && detailLib.includes("اقامتگاه ممتاز") && detailLib.includes("رزرو فوری") && detailLib.includes("مهمان‌نواز"), "feature chips (ممتاز/رزرو فوری/مهمان‌نواز) derived from real flags");
check(detailView.includes("فضای خواب") && detailView.includes("d.beds > 0"), "sleeping spaces section only when real beds exist");
check(detailView.includes("مشاهده همه (${faNum(d.amenities.length)} گزینه)") || detailView.includes("گزینه)"), "amenities «مشاهده همه (N گزینه)» expand");
check(detailView.includes("ویژگی‌ها"), "features section exists");

// ───────────── ۴) تقویم / نرخ ─────────────

check(detailView.includes('id="calendar"') && detailView.includes("تقویم / نرخ"), "calendar/rates section in main flow (jajiga)");
check(detailView.includes("ارقام به تومان می‌باشند"), "calendar note «ارقام به تومان می‌باشند»");
check(detailView.includes("راهنمای تقویم") && detailView.includes("legendOpen"), "calendar legend dialog (راهنمای تقویم)");
check(detailView.includes("پاک کردن") && detailView.includes('setDates({ checkIn: "", checkOut: "" })'), "calendar clear button (ججیگا «پاک کردن»)");
check(detailView.includes("JalaliRangeCalendar") && detailView.includes("monthsShown={2}"), "two-month priced Jalali calendar in body");
check(detailView.includes("gزارش") === false && detailView.split("گزارش خطا").length >= 3, "«گزارش خطا» wired on about + calendar sections");

// ───────────── ۵) مقررات ─────────────

check(detailLib.includes("cancelPolicyDetail") && detailLib.includes("سیاست متعادل") && detailLib.includes("سیاست منعطف") && detailLib.includes("سیاست سخت‌گیرانه"), "real cancellation policy text per policy key");
check(detailView.includes("مقررات لغو رزرو") && detailView.includes("توضیحات بیشتر"), "cancellation section with expand toggle");
check(detailView.includes("مقررات اقامتگاه") && detailView.includes("ساعت ورود") && detailView.includes("ساعت خروج"), "stay rules section with real check-in/out times");
check(detailView.includes("rulesList"), "rules list from real data");

// ───────────── ۶) نقشه ─────────────

check(detailView.includes('id="map"') && detailView.includes("<StayLocationMap"), "map section with real location map");
check(detailView.includes("نمایش نقشه بزرگ‌تر"), "bigger map dialog button");
check(detailView.includes('geoStatus === "VERIFIED"'), "verified geo badge from real region status");

// ───────────── ۷) امتیازات / نظرات / میزبان ─────────────

check(detailLib.includes("ratingCategoryRows") && detailLib.includes("نظافت اقامتگاه") && detailLib.includes("صحت مطالب") && detailLib.includes("مکان اقامتگاه"), "rating categories map to real DB breakdown");
check(detailLib.includes("r.value > 0"), "rating rows without data are hidden (no fake scores)");
check(detailView.includes("امتیازات") && detailView.includes("از ۵"), "ratings summary card «N از ۵»");
check(detailView.includes("مشاهده همه ({faNum(d.reviewCount)} نظر)") && detailView.includes("reviewsOpen"), "«مشاهده همه (N نظر)» reviews dialog");
check(detailView.includes("پاسخ میزبان"), "host replies shown on reviews");
check(detailView.includes("میزبان ویلاسنتو از") && detailView.includes("مشاهده سایر اقامتگاه‌های میزبان"), "host card with real join date + jump to host stays");

// ───────────── ۸) اقامتگاه‌های میزبان و مشابه ─────────────

check(detailLib.includes("hostStaysHeading") && detailLib.includes("سایر اقامتگاه‌های"), "host stays heading «سایر اقامتگاه‌های X»");
check(detailView.includes("hostStay") && detailView.includes("هر شب از"), "host stays cards with real nightly price");
check(detailLib.includes("similarSpecLine") && detailLib.includes("خوابه") && detailLib.includes("متر") && detailLib.includes("مهمان"), "similar card spec line «N خوابه . X متر . تا Y مهمان» (real fields)");
check(detailView.includes("سایر اقامتگاه‌های مشابه"), "«سایر اقامتگاه‌های مشابه» more section");
check(detailView.includes('href={d.region?.nameEn ? `/stay/${d.region.nameEn}` : "/stay"}'), "view-more links to the real destination results page");

// ───────────── ۹) کارت رزرو (سبک ججیگا) ─────────────

check(detailView.includes("نرخ هر شب از"), "booking card headline «نرخ هر شب از X تومان»");
check(detailView.includes("تاریخ سفر") && detailView.includes("تاریخ ورود") && detailView.includes("تاریخ خروج"), "travel date fields jump to calendar (jajiga booking box)");
check(detailView.includes("ثبت درخواست رزرو") && detailView.includes("ثبت درخواست رایگان است؛ پرداخت پس از صدور کد رزرو"), "CTA «ثبت درخواست رزرو» + real free-request note");
check(detailView.includes("ضمانت تحویل") && detailView.includes("onOpenGuarantee") && detailView.includes("bookingGuaranteeFa"), "delivery guarantee dialog (real booking flow text)");
check(detailView.includes("راهنمای رزرو") && detailView.includes("onOpenGuide") && detailView.includes("bookingGuideFaqs"), "booking guide FAQ drawer");
check(detailLib.includes("چطور رزرو کنم؟") && detailLib.includes("رزرو فوری چیست؟"), "FAQ questions match the real booking flow");
check(detailView.includes("گزارش خطا") && detailView.includes("باز کردن پشتیبانی آنلاین ویلاسنتو"), "«گزارش خطا» opens the real support widget with stay context");
check(detailView.includes("setSupportContext") && detailView.includes('type: "STAY"'), "support context carries the real accommodation");

// ───────────── ۱۰) سرویس: داده واقعی ─────────────

check(stayService.includes("BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.COMPLETED"), "bookingsCount counts only confirmed/completed bookings");
check(stayService.includes("bookingsCount: successfulBookings"), "stayDetail returns real bookingsCount");
check(stayService.includes("hostId: prop.hostId") && stayService.includes("hostStays: hostStays.map"), "hostStays = real same-host published stays");
check(stayService.includes("bedrooms: s.bedrooms") && stayService.includes("buildArea: s.buildArea") && stayService.includes("capacity: s.capacity"), "similar cards carry real bedrooms/area/capacity");
check(apiLib.includes("bookingsCount?: number") && apiLib.includes("hostStays?:"), "StayDetailT extended with optional real fields (SSR-safe)");

// ───────────── ۱۱) اسکریپت تست ثبت شده ─────────────

check(JSON.parse(pkg).scripts["test:stay-detail-jajiga"] === "node scripts/test-stay-detail-jajiga.mjs", "test:stay-detail-jajiga script registered in package.json");

// ───────────── ۱۲) منطق خالص — اجرای واقعی ─────────────

execSync(
  `npx -y esbuild src/lib/stayDetailJajiga.ts --bundle --platform=node --format=esm --alias:@=./src --outfile=.test-bundle/stayDetailJajiga.mjs`,
  { cwd: root, stdio: "pipe" }
);
const {
  STAY_SECTION_TABS, staySpecRows, stayFeatureChips, stayTrustLine,
  cancelPolicyDetail, ratingCategoryRows, similarSpecLine, hostStaysHeading,
} = await import(path.join(root, ".test-bundle", "stayDetailJajiga.mjs"));

const sample = {
  id: "p1", code: "VS-101", slug: "villa-shandiz-st-013", title: "ویلا شاندیز", type: "VILLA", typeLabel: "ویلا",
  description: "", address: "", lat: 36.4, lng: 59.2,
  city: "مشهد", province: "خراسان رضوی", area: null,
  region: { id: "r1", name: "شاندیز", nameEn: "shandiz", type: "VILLAGE", geoStatus: "VERIFIED" },
  locationLabel: "شاندیز", buildArea: 200, landArea: 450,
  bedrooms: 3, bathrooms: 2, capacity: 10, beds: 6, floors: 2,
  basePrice: 2500000, weekendPrice: 3000000, cleaningFee: 0, deposit: 0, minNights: 1,
  checkInTime: "14:00", checkOutTime: "12:00", rules: "", rulesList: [],
  cancelPolicy: "MODERATE", cancelPolicyLabel: "متوسط", instantBooking: true,
  ratingAvg: 4.8, reviewCount: 12, viewCount: 0, isFeatured: true,
  images: [], amenities: [], host: null, reviews: [],
  ratingBreakdown: { cleanliness: 4.9, accuracy: 4.7, location: 4.8 },
  favorited: false, similar: [],
};

// تب‌ها
assert.deepEqual(STAY_SECTION_TABS.map((t) => t.label), ["تصاویر", "مشخصات", "نرخ", "نقشه", "نظرات", "میزبان"], "tab labels match jajiga exactly");

// مشخصات — همه از فیلدهای واقعی
const specs = staySpecRows(sample);
assert.ok(specs.some((r) => r.value === "تا ۱۰ مهمان"), "capacity row «تا ۱۰ مهمان»");
assert.ok(specs.some((r) => r.value === "۳ اتاق‌خواب و ۶ دست رختخواب"), "bedrooms + bedding combined row");
assert.ok(specs.some((r) => r.value === "۲۰۰ متر" && r.label === "زیربنا"), "build area row");
assert.ok(specs.some((r) => r.value === "۴۵۰ متر" && r.label === "زمین و محوطه"), "land area row");
assert.ok(specs.some((r) => r.value === "منطقه روستایی"), "region type «منطقه روستایی» like jajiga");
assert.ok(!specs.some((r) => r.value === "—"), "no placeholder dashes — rows without data are omitted");
const sparse = staySpecRows({ ...sample, landArea: 0, floors: 0, beds: 0, region: null });
assert.ok(!sparse.some((r) => r.label === "زمین و محوطه" || r.label === "طبقه" || r.label === "موقعیت"), "zero/null fields produce no rows");

// ویژگی‌ها
const chips = stayFeatureChips(sample);
assert.deepEqual(chips.map((c) => c.key), ["featured", "instant", "hospitable"], "feature chips from real flags + rating rule (4.8/12 ≥ 4.5/5)");
assert.deepEqual(stayFeatureChips({ ...sample, isFeatured: false, instantBooking: false, ratingAvg: 4.2, host: { id: "h", name: "ع", photo: null, verified: true, since: "" } }).map((c) => c.key), ["verified-host"], "low rating stays unbadged; verified host only");

// رزرو موفق
assert.equal(stayTrustLine(0), null, "no bookings → no trust line (never invented)");
assert.equal(stayTrustLine(12), "۱۲ رزرو موفق", "real confirmed count shown in Persian digits");

// سیاست لغو
assert.ok(cancelPolicyDetail("MODERATE").startsWith("سیاست متعادل"), "moderate policy text");
assert.ok(cancelPolicyDetail("FLEXIBLE").startsWith("سیاست منعطف"), "flexible policy text");
assert.ok(cancelPolicyDetail("STRICT").startsWith("سیاست سخت‌گیرانه"), "strict policy text");

// امتیازات — فقط دسته‌های واقعی دارای داده
const rows = ratingCategoryRows(sample.ratingBreakdown);
assert.deepEqual(rows.map((r) => r.label), ["نظافت اقامتگاه", "صحت مطالب", "مکان اقامتگاه"], "three real rating categories with jajiga labels");
assert.deepEqual(ratingCategoryRows({ cleanliness: 4.9, accuracy: 0, location: 0 }).map((r) => r.label), ["نظافت اقامتگاه"], "zero categories are hidden");

// کارت مشابه
assert.equal(similarSpecLine({ bedrooms: 2, buildArea: 97, capacity: 10 }), "۲ خوابه . ۹۷ متر . تا ۱۰ مهمان", "spec line format like jajiga");
assert.equal(similarSpecLine({}), "", "empty spec line when no real numbers");
assert.equal(hostStaysHeading("عباس"), "سایر اقامتگاه‌های عباس", "host stays heading");
assert.equal(hostStaysHeading(null), null, "no heading without host name");

console.log("\nهمه تست‌های صفحه جزئیات اقامتگاه (سبک jajiga.com/room) پاس شدند. ✓");
