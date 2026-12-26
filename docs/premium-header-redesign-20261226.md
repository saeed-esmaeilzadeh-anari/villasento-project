# VillaSento Premium Header Redesign

Date: 2026-12-26  
Branch: `feat/premium-header-redesign-20261226`  
Base commit: `fae5a7e7e6602c1240817ce3c391c23c264f1efc`

## Scope

This change is limited to the public site header in `src/components/site/Header.tsx`.

- Kept the existing VillaSento logo asset and brand name.
- Reduced desktop navigation density by keeping **خرید ویلا**, **اجاره روزانه ویلا**, and **جستجوی املاک** visible and grouping monthly rent, garden-villa browsing, and articles under **سایر بخش‌ها**.
- Removed decorative/redundant desktop navigation icons while retaining recognizable icons in the mobile drawer, grouped menu, and utility actions.
- Refined the responsive layout, listing CTA hierarchy, account menu, notification menu, support contact action, and mobile drawer.
- Added accessible mobile drawer title/description, descriptive labels, visible keyboard-focus states, and reduced-motion transition handling.
- Preserved the existing sticky/static header distinction, theme settings panel, auth dialog, notification endpoints, account routes, and role-based admin link.

## Existing routes retained

- `/l/buy-villa`
- `/stay`
- `/l/rent-villa`
- `/search?types=GARDEN_VILLA`
- `/search`
- `/articles`
- `/new-listing`
- `/account`
- `/favorites`
- `/compare`
- `/admin` (still shown only to ADMIN/SUPER_ADMIN)

## Explicit non-goals

No API contract, database schema, authentication logic, role policy, listing/search business logic, global stylesheet, footer, dashboard, property detail page, or theme preference implementation was changed.

## Regression test

Run:

```bash
npm run test:premium-header
```

The test checks the existing header routes, desktop/mobile navigation structure, account-role guards, auth hooks, notification operations, theme panel, and accessibility-related hooks.

## Validation notes

- The source-level regression test was added to the repository and wired into the main GitHub Actions build workflow.
- GitHub Actions must still confirm the new test, lint, type-check, remaining tests, and production build.
- A browser-based visual pass and before/after screenshots at desktop/mobile breakpoints and light/dark themes were not captured in this repository-editing session. Do not treat screenshot QA as completed.
