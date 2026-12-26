import assert from "node:assert/strict";
import fs from "node:fs";

const read = (file) => fs.readFileSync(file, "utf8");
const account = read("src/views/AccountView.tsx");
const admin = read("src/views/AdminView.tsx");
const css = read("src/app/globals.css");
const theme = read("src/components/theme/ThemeProvider.tsx");

const accountTabs = [
  "overview", "bookings", "wallet", "listings", "visits",
  "messages", "favorites", "hunter", "activity", "profile",
];
for (const tab of accountTabs) {
  assert.match(account, new RegExp(`key: "${tab}"`), `account tab missing: ${tab}`);
  assert.match(account, new RegExp(`value="${tab}"`), `account tab content missing: ${tab}`);
}
assert.match(account, /useAuth\(\)/);
assert.match(account, /navigate\("\/\?auth=1"\)/);
assert.match(account, /vs-dashboard-shell vs-account-shell/);
assert.match(account, /vs-account-nav-item/);

const adminSections = [
  "dashboard", "listings", "trust", "finance", "users", "agents",
  "requests", "support", "cms", "regions", "seo-autopilot",
  "growth", "comms", "retargeting", "settings", "audit",
];
for (const section of adminSections) {
  assert.match(admin, new RegExp(`key: "${section}"`), `admin section missing: ${section}`);
  assert.match(admin, new RegExp(`renderActive === "${section}"`), `admin section renderer missing: ${section}`);
}
assert.match(admin, /\["ADMIN", "SUPER_ADMIN"\]/);
assert.match(admin, /item\.key === "support"/);
assert.match(admin, /\["ADMIN", "SUPER_ADMIN", "AGENT"\]/);
assert.match(admin, /vs-dashboard-shell vs-admin-shell/);
assert.match(admin, /vs-admin-nav-item-active/);
assert.match(admin, /NAV_GROUPS/);
assert.match(admin, /sidebarCollapsed/);
assert.match(admin, /vs-admin-page-heading/);

for (const selector of [
  ".vs-account-shell", ".vs-admin-shell", ".vs-dashboard-hero",
  ".vs-account-nav", ".vs-admin-nav", ".vs-account-overview",
  ".vs-admin-overview", ".vs-admin-nav-group", ".vs-admin-sidebar-collapsed",
  ".vs-admin-page-heading", ".vs-date-range", ".vs-date-range-preset",
  ".dark .vs-account-shell",
  ".dark .vs-admin-nav", "@media (max-width: 640px)",
  "@media (prefers-reduced-motion: reduce)",
]) {
  assert.ok(css.includes(selector), `dashboard style selector missing: ${selector}`);
}
assert.match(theme, /type ThemeMode = "light" \| "dark" \| "auto" \| "system"/);
assert.match(theme, /html\.classList\.toggle\("dark"/);
assert.match(theme, /dataset\.palette/);
assert.match(css, /font-family: "Vazirmatn"/);

console.log("Premium dashboard UI source guards passed. Existing routes, role access, theme modes and responsive styles are preserved.");
