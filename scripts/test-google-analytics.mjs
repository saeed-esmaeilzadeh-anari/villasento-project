import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const [layout, tracker] = await Promise.all([
  read("../src/app/layout.tsx"),
  read("../src/components/analytics/GoogleAnalyticsTracker.tsx"),
]);

assert.match(layout, /NEXT_PUBLIC_GOOGLE_ANALYTICS_ID/);
assert.match(layout, /google-analytics-init/);
assert.match(layout, /googletagmanager\.com\/gtag\/js\?id=/);
assert.match(layout, /send_page_view:\s*false/);
assert.match(layout, /<GoogleAnalyticsTracker\s*\/>/);
assert.match(tracker, /usePathname\(\)/);
assert.match(tracker, /gtag\("event",\s*"page_view"/);
assert.match(tracker, /page_path:/);
assert.match(tracker, /page_location:/);
assert.match(tracker, /page_title:/);

console.log("Google Analytics 4 integration regression tests passed.");
