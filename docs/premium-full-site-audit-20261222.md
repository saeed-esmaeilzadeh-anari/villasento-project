# VillaSento Full-Site Premium Experience — Repository Audit

**Audit date:** 2026-12-22  
**Base branch:** `main`  
**Working branch:** `feat/premium-full-site-experience-20261222`  
**Repository:** https://github.com/saeed-esmaeilzadeh-anari/villasento-project

## 1. Baseline and prior work

The current `main` branch was used as the implementation baseline. The repository default branch is `main`.

The following relevant work was already merged and has been preserved:
- PR #65 — premium user and administrator dashboard redesign (merged 2026-12-22).
- PR #66 — premium homepage redesign (merged 2026-12-22).
- PR #64 — Jalali date input standardization (merged 2026-12-22).
- PR #62 — daily-rental discovery and conversion improvements (merged 2026-12-22).
- PR #63 — ZarinPal and wallet integration (merged 2026-12-22).

This implementation does not redo those features or replace their business logic.

## 2. Current application architecture

The project uses the Next.js App Router for its entry points and selected clean, crawlable pages. The root application shell in `src/app/page.tsx` also hosts the existing client-side route resolver for the application workspaces. This is an intentional architecture and has been preserved.

### Public and clean routes found in the repository

- `/` — homepage.
- `/stay` and `/stay/[ref]` — daily accommodation search and detail.
- `/l/[slug]` — property/category landing pages.
- `/property/[id]` and `/property/[id]/share` — property detail and share page.
- `/articles` and `/article/[slug]` — editorial listing and detail.
- `/city/[slug]` and `/region/[slug]` — geographic discovery pages.
- `/agents/[slug]` — agent profile.
- `/host/stays` — host accommodation management.
- `/page/[slug]` — CMS pages.

### Client-routed application workspaces found in `src/app/page.tsx`

- `/search`
- `/new-listing` and `/new-listing/[id]`
- `/compare`
- `/requests`
- `/favorites`
- `/account` and account subsections
- `/account/messages/[id]`
- `/admin` and admin sections

The route list above is derived from the current source tree and route dispatcher; it is not a proposed new route structure.

## 3. Existing data and workflow architecture

- Homepage data is aggregated by `GET /api/home`. The current handler obtains latest, featured and most-viewed properties, banners, articles, FAQs, published property counts, city counts, featured regions and site settings.
- Property search uses the existing `SearchView`, shared `SearchBox`, region lookup and `PropertyCard` components.
- Daily stays use separate search and detail experiences (`StayResultsView`, `StayDetailView`, `StayCard`, calendar/date and guest-selection components). Booking availability and price quotes are obtained from the server; the UI must not invent availability or totals.
- Host stay management already contains real API-backed create/edit/calendar/booking workflows and per-user draft persistence.
- Property registration is already a multi-step, API-backed workflow with image/video uploads and location controls.
- Customer and administrator workspaces already use the role-aware dashboard shell introduced by PR #65.
- The root layout preserves current metadata, canonical URL, Open Graph, JSON-LD, Google Analytics, Yektanet, Growth Funnel, retargeting, push notification and support mounting.
- The theme system supports light/dark mode and saved palette, font-size, density and radius preferences. Vazirmatn is locally bundled.

## 4. Existing shared component architecture

Important shared components include:
- Site shell: `Header`, `Footer`, `AuthDialog`.
- Discovery: `SearchBox`, `RegionCombobox`, `PropertyCard`, `StayCard`, `SmartImage`, `MapView`, `StayMap`.
- Forms: shared UI inputs, selects, dialogs, date/time pickers and currency input.
- Feedback and metrics: `EmptyState`, `StatCard`, skeleton components and status badges.
- UI primitives: Button, Card, Input, Textarea, Select, Dialog, Dropdown Menu, Popover, Tabs and Table.

## 5. Design and experience findings

The audit found that major product capabilities and several polished page-specific experiences already exist. The most useful low-risk improvement was therefore to strengthen shared foundations instead of replacing pages or duplicating features.

The primary consistency opportunities addressed in this branch:
- Shared controls used different base heights and corner treatments.
- Cards and listing surfaces needed more consistent border and elevation treatment.
- Menus, dialogs and popovers needed a more unified surface treatment.
- Property cards and stay cards needed the same premium interaction language.
- Shared empty and statistics states needed a consistent presentation and dark-mode-safe semantic colors.
- Full product page roots needed stable, explicit styling scopes for ongoing responsive and visual QA.

## 6. Implementation in this branch

### Shared UI primitives
- Standardized the default button height and rounded treatment while retaining small and icon variants.
- Unified base card radius.
- Improved input and textarea control height/radius.
- Unified select trigger/menu sizing and item radius.
- Refined dialog, dropdown and popover surfaces.
- Kept component-provided class overrides and Radix behavior intact.

### Shared product surfaces
- Added consistent premium surface tokens and softer elevation for property/stay cards.
- Applied dedicated style scopes to property search, listing creation, property details, stay results, stay details, host stay management and article listing.
- Improved reusable empty-state icon treatment.
- Improved warning/danger statistic icon colors in dark mode.

### Files changed
- `src/app/globals.css`
- `src/components/ui/button.tsx`
- `src/components/ui/card.tsx`
- `src/components/ui/input.tsx`
- `src/components/ui/textarea.tsx`
- `src/components/ui/select.tsx`
- `src/components/ui/dialog.tsx`
- `src/components/ui/dropdown-menu.tsx`
- `src/components/ui/popover.tsx`
- `src/components/site/PropertyCard.tsx`
- `src/components/site/StayCard.tsx`
- `src/components/site/SearchBox.tsx`
- `src/components/site/misc.tsx`
- `src/views/SearchView.tsx`
- `src/views/ListingForm.tsx`
- `src/views/StayResultsView.tsx`
- `src/views/StayDetailView.tsx`
- `src/views/PropertyView.tsx`
- `src/views/HostStaysView.tsx`
- `src/views/ArticlesView.tsx`

## 7. Intentionally unchanged

No database schema, production data, API contract, payment flow, authentication policy, role authorization, map provider, route mapping, environment variable, analytics integration or deployment configuration was changed in this UI foundation pass.

Existing homepage and dashboard work from PRs #66 and #65 remains in the baseline.

## 8. Verification still required

The implementation must be checked against the repository's existing scripts and CI workflow:
- stay discoverability and booking-related regressions;
- forms/location/map and Jalali date regressions;
- finance/payment and notification regressions;
- support role separation;
- dashboard UI regressions;
- internal routes and SEO;
- ESLint;
- TypeScript;
- production build.

Browser-based responsive screenshots, keyboard navigation, color contrast, real light/dark rendering and console/hydration checks are separate visual QA tasks. They must not be reported as verified without browser evidence.

## 9. Scope note

This branch establishes a product-wide shared design foundation and applies it to key user journeys. It is not a claim that every individual admin table, every form step, every support state or every route has undergone a complete manual visual review. Those require page-by-page visual QA and follow-up improvements based on actual rendered output.
