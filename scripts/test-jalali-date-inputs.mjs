import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { toGregorian, toJalaali } = require("jalaali-js");
const root = process.cwd();

function read(file) {
  return fs.readFileSync(path.join(root, file), "utf8");
}

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return walk(absolute);
    return /\.tsx$/.test(entry.name) ? [absolute] : [];
  });
}

// All frontend controls that accept a calendar date must be custom Jalali
// controls. Native date/datetime-local controls are browser/OS-dependent.
const uiFiles = walk(path.join(root, "src"));
const nativeControls = [];
for (const file of uiFiles) {
  const source = fs.readFileSync(file, "utf8");
  const pattern = /\btype\s*=\s*["'](?:date|datetime-local)["']/g;
  for (const match of source.matchAll(pattern)) {
    nativeControls.push(`${path.relative(root, file)}: ${match[0]}`);
  }
}
assert.deepEqual(nativeControls, [], "Native Gregorian date controls remain in the frontend");

// Verify all known entry points use the shared Jalali UI.
const host = read("src/views/HostStaysView.tsx");
const wallet = read("src/views/WalletTab.tsx");
const retargeting = read("src/views/admin/Retargeting.tsx");
const datePicker = read("src/components/site/JalaliDatePicker.tsx");
const dateTimePicker = read("src/components/site/JalaliDateTimePicker.tsx");
const property = read("src/views/PropertyView.tsx");
const adminListings = read("src/views/admin/Listings.tsx");
const adminRequests = read("src/views/admin/Requests.tsx");
const staySearch = read("src/components/site/StaySearchHeader.tsx");
const stayCalendar = read("src/components/site/JalaliRangeCalendar.tsx");

assert.match(host, /JalaliDatePicker/);
assert.match(host, /value=\{calendarDate\}/);
assert.match(host, /value=\{calendarTo\}/);
assert.match(wallet, /JalaliDateRange/);
assert.match(retargeting, /JalaliDateTimePicker/);
assert.match(retargeting, /scheduledAt: scheduledAt \|\| null/);
assert.match(datePicker, /onChange: \(gregorianISO: string\)/);
assert.match(datePicker, /faDate\(value\)/);
assert.match(datePicker, /J_WEEKDAYS/);
assert.match(datePicker, /presets = false/);
assert.match(datePicker, /last-7-days/);
assert.match(datePicker, /last-30-days/);
assert.match(datePicker, /previous-month/);
assert.match(dateTimePicker, /JalaliDatePicker/);
assert.match(dateTimePicker, /PersianTimePicker/);
assert.match(dateTimePicker, /candidate\.toISOString\(\)/);
assert.match(property, /JalaliDatePicker/);
assert.match(adminListings, /JalaliDateRange/);
assert.match(adminRequests, /JalaliDateRange/);
assert.match(staySearch, /JalaliRangeCalendar/);
assert.match(stayCalendar, /buildMonth|J_MONTHS|J_WEEKDAYS/);

// The trigger's classes (e.g. h-10) must never reach the calendar popup.
assert.doesNotMatch(datePicker, /className=\{cn\(buttonClassName\)\}/);

// Range calendars: Jalali day labels, and day 1 sits under its real weekday.
assert.match(stayCalendar, /faDayOfMonth\(d\)/);
assert.match(read("src/components/site/StayRangePicker.tsx"), /faDayOfMonth\(d\)/);
const { buildMonth, faDayOfMonth } = await import("../src/lib/fa.ts");
for (let jy = 1405; jy <= 1408; jy++) {
  for (let jm = 1; jm <= 12; jm++) {
    const cells = buildMonth(jy, jm).weeks.flat();
    const column = cells.findIndex(Boolean);
    const [y, m, d] = cells[column].split("-").map(Number);
    assert.equal(column, (new Date(y, m - 1, d).getDay() + 1) % 7, `weekday column of ${jy}/${jm}/1`);
    assert.equal(faDayOfMonth(cells[column]), "۱", `day label of ${jy}/${jm}/1`);
  }
}

// Persian date arithmetic must round-trip to the Gregorian database/API key.
const known = toGregorian(1405, 10, 1);
assert.deepEqual(
  { gy: known.gy, gm: known.gm, gd: known.gd },
  { gy: 2026, gm: 12, gd: 22 },
  "1405/10/01 must map to 2026-12-22"
);
const roundTrip = toJalaali(known.gy, known.gm, known.gd);
assert.deepEqual(
  { jy: roundTrip.jy, jm: roundTrip.jm, jd: roundTrip.jd },
  { jy: 1405, jm: 10, jd: 1 }
);

const leapDay = toGregorian(1403, 12, 30);
const leapRoundTrip = toJalaali(leapDay.gy, leapDay.gm, leapDay.gd);
assert.deepEqual(
  { jy: leapRoundTrip.jy, jm: leapRoundTrip.jm, jd: leapRoundTrip.jd },
  { jy: 1403, jm: 12, jd: 30 }
);

console.log(`Jalali date input guards passed across ${uiFiles.length} frontend TSX files.`);
