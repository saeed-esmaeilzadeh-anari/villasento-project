import assert from "node:assert/strict";
import fs from "node:fs";

const header = fs.readFileSync("src/components/site/Header.tsx", "utf8");

const requiredRoutes = [
  "/l/buy-villa",
  "/stay",
  "/l/rent-villa",
  "/search?types=GARDEN_VILLA",
  "/search",
  "/articles",
  "/new-listing",
  "/account",
  "/favorites",
  "/compare",
  "/admin",
];
for (const route of requiredRoutes) {
  assert.ok(header.includes(route), `existing header route missing: ${route}`);
}

assert.match(header, /export const DEFAULT_MENU: MenuItem\[\] = \[/);
assert.match(header, /const PRIMARY_MENU = \[DEFAULT_MENU\[0\], DEFAULT_MENU\[1\], DEFAULT_MENU\[5\]\]/);
assert.match(header, /const MORE_MENU = \[DEFAULT_MENU\[2\], DEFAULT_MENU\[3\], DEFAULT_MENU\[4\]\]/);
assert.match(header, /aria-label="ناوبری اصلی موبایل"/);
assert.match(header, /aria-label="ناوبری اصلی دسکتاپ"/);
assert.match(header, /aria-current=\{active \? "page" : undefined\}/);
assert.match(header, /showIcon=\{false\}/);
assert.match(header, /<SheetTitle/);
assert.match(header, /<SheetDescription/);
assert.match(header, /focus-visible:ring-2/);
assert.match(header, /motion-reduce:transition-none/);
assert.match(header, /const supportPhoneHref =/);
assert.match(header, /<AuthDialog \/>/);
assert.match(header, /<ThemeSettingsPanel open=\{themeOpen\} onOpenChange=\{setThemeOpen\} \/>/);

// Existing account, role, authentication, and notification behavior must remain wired.
assert.match(header, /const canPanel = me && me\.role !== "CUSTOMER"/);
assert.match(header, /me\.role === "ADMIN" \|\| me\.role === "SUPER_ADMIN"/);
assert.match(header, /openAuth\(\)/);
assert.match(header, /logout\(\)/);
assert.match(header, /api\.get<NotificationResponse>\("\/api\/notifications"\)/);
assert.match(header, /api\.post\("\/api\/notifications", \{ ids: \[notification\.id\] \}\)/);
assert.match(header, /api\.post\("\/api\/notifications", \{\}\)/);
assert.match(header, /markAllNotificationsRead/);
assert.match(header, /markNotificationRead/);
assert.match(header, /<DropdownMenuContent/);

// Public API behavior and route contracts are not part of this presentation-only change.
assert.match(header, /api\.get<\{ site\?: \{ supportPhone: string \} \}>\('\/api\/home'\)/);
assert.match(header, /window\.location\.assign\(item\.to\)/);
assert.match(header, /navigate\(item\.to\)/);

console.log("Premium header regression guards passed: routes, mobile navigation, role access, authentication, notifications, theme and accessibility hooks remain present.");
