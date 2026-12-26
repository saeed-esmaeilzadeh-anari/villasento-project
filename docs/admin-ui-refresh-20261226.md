# Admin workspace UI refinements — 2026-12-26

## Scope

This change builds on the existing VillaSento premium dashboard and Jalali date controls. It does not replace the authentication model, routes, APIs, persistence layer, Prisma schema, or theme provider.

## Admin shell

- The administration menu is grouped by operational area while retaining the existing section keys and destinations.
- Desktop administrators can collapse the sidebar to an icon rail and expand it again.
- Small-screen navigation remains horizontally scrollable; group headings are hidden at that breakpoint.
- Each admin section now has a contextual page heading and breadcrumb.
- The AGENT role continues to see only the Support workspace.

## Date range filters

The shared `JalaliDateRange` accepts an optional `presets` flag. When enabled on admin listing and visit filters, it offers today, yesterday, the last 7 days, the last 30 days, the current Jalali month, and the previous Jalali month.

The component continues to send Gregorian `YYYY-MM-DD` strings through the existing callbacks. The current Jalali month boundaries are calculated through `jalaali-js`; no API or database date contract changes.

## Regression coverage

- `npm run test:dashboard-ui` checks the existing admin/account navigation and new grouped/collapsed admin shell selectors.
- `npm run test:jalali-dates` checks existing Jalali input contracts and the new range preset definitions.
