import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const [header, footer, home, stayPage, stayDetailPage, stayResults, staySearch, staysService, landings, hostPage] =
  await Promise.all([
    read("../src/components/site/Header.tsx"),
    read("../src/components/site/Footer.tsx"),
    read("../src/views/HomeView.tsx"),
    read("../src/app/stay/page.tsx"),
    read("../src/app/stay/[ref]/page.tsx"),
    read("../src/views/StayResultsView.tsx"),
    read("../src/components/site/StaySearchHeader.tsx"),
    read("../src/server/services/stays.ts"),
    read("../src/lib/landings.ts"),
    read("../src/app/host/stays/page.tsx"),
  ]);

function check(condition, message) {
  assert.ok(condition, message);
  console.log("✓ " + message);
}

// Header: make daily, monthly and purchase flows unmistakably distinct.
check(header.includes('label: "اجاره روزانه ویلا", to: "/stay"'), "primary navigation exposes daily villa rental");
check(header.includes('label: "رهن و اجاره ماهانه", to: "/l/rent-villa"'), "primary navigation separates monthly rental");
check(header.includes('label: "خرید ویلا", to: "/l/buy-villa"'), "primary navigation links to the villa purchase landing page");
check(header.includes('const CLEAN_ROUTE_TOS = ["/stay", "/l"]'), "server-rendered stay and landing routes bypass the SPA hash router");
check(
  header.includes("const links = DEFAULT_MENU;") &&
    header.includes("const PRIMARY_MENU = [DEFAULT_MENU[0], DEFAULT_MENU[1], DEFAULT_MENU[4]];") &&
    header.includes("const MORE_MENU = [DEFAULT_MENU[2], DEFAULT_MENU[3], DEFAULT_MENU[5]];") &&
    header.includes("{links.map((item) => {") &&
    header.includes("{PRIMARY_MENU.map((item) => {") &&
    header.includes("{MORE_MENU.map((item) => {"),
  "desktop and mobile navigation derive from the same existing menu model"
);

// Footer: direct routes exist for visitors and hosts.
check(footer.includes('href="/stay"') && footer.includes("اجاره روزانه ویلا و باغ‌ویلا"), "footer exposes daily rental directly");
check(footer.includes('href="/l/rent-villa"') && footer.includes("رهن و اجاره ماهانه ویلا"), "footer labels the monthly rental path explicitly");
check(footer.includes('href="/l/buy-villa"') && footer.includes("خرید ویلا و باغ‌ویلا"), "footer exposes villa purchase separately");
check(footer.includes('href="/host/stays"') && footer.includes("ثبت و مدیریت اقامتگاه"), "footer exposes the existing host accommodation area");

// Homepage: daily rental is prominent, and three business paths remain separate.
check(home.includes('href: "/stay"') && home.includes('title: "اجاره روزانه ویلا و باغ‌ویلا"'), "homepage daily-rental category points to /stay");
check(home.includes('href: "/l/rent-villa"') && home.includes("رهن و اجاره ماهانه"), "homepage monthly-rental category points to its landing page");
check(home.includes('href: "/l/buy-villa"') && home.includes("خرید ویلا و باغ‌ویلا"), "homepage purchase category points to its landing page");
check(home.includes("مشاهده ویلاهای قابل رزرو") && home.includes('href="/stay"'), "homepage primary accommodation CTA opens daily rental");
check(home.includes('href="/host/stays"') && home.includes("ثبت اقامتگاه"), "homepage includes the existing host registration CTA");
check(!home.includes('/search?tt=RENT&types=VILLA'), "daily rental is no longer misrouted to monthly property search");

// Stay search and results: preserve the existing booking journey and improve clarity.
check(stayResults.includes("اجاره روزانه ویلا و باغ‌ویلا") && stayResults.includes("ثبت یا مدیریت اقامتگاه"), "stay results clearly identify daily rental and host registration");
check(stayResults.includes("<StaySearchHeader") && stayResults.includes("<StayFilters") && stayResults.includes("<StayMap"), "existing destination, calendar, filter and map components remain wired");
check(staySearch.includes("<JalaliRangeCalendar") && staySearch.includes("<GuestsSelector"), "Jalali date selection and guest selection remain in the stay search");
check(staysService.includes('transactionType: "STAY"') && staysService.includes('basePrice: { gt: 0 }'), "public stay inventory still requires published STAY properties with positive nightly prices");
check(hostPage.includes("<HostStaysShell") && hostPage.includes("HostStaysShell"), "host CTA targets the existing host accommodation route");

// SEO: canonical/indexability safeguards and structured data use actual inventory.
check(stayPage.includes('alternates: { canonical: "/stay" }'), "daily rental landing has a stable canonical URL");
check(stayPage.includes("MIN_INDEXABLE_LISTINGS") && stayPage.includes("!hasDynamicParams"), "indexability threshold is retained and filtered URLs are noindex");
check(stayPage.includes('where: STAY_WHERE') && stayPage.includes('select: { id: true, slug: true, title: true }'), "collection structured data is sourced only from real bookable inventory");
check(stayPage.includes('"@type": "CollectionPage"') && stayPage.includes('"@type": "Accommodation"'), "daily rental landing outputs CollectionPage and real Accommodation list items");
check(stayDetailPage.includes("stayJsonLd") && stayDetailPage.includes('"vs-jsonld-stay-ssr"'), "individual accommodation pages retain server-rendered Accommodation structured data");
check(landings.includes('slug: "rent-villa"') && landings.includes('tt: ["RAHN", "RAHN_RENT", "RENT"]'), "monthly rental landing remains separate from daily STAY inventory");

console.log("\nVillaSento stay discoverability regression checks passed.");
