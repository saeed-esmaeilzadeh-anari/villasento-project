# VilaSento AI SEO Autopilot — Technical Audit & Architecture

**Audit date:** 2026-12-06  
**Repository:** `saeed-esmaeilzadeh-anari/villasento-project`  
**Base branch:** `main`  
**Base commit inspected:** `3c0ff84d14ee7b65e76a2bb6b2132a16a9068dde`  
**Implementation branch:** `feat/ai-seo-autopilot`

This document records the repository evidence and the proposed implementation boundary. It is not a claim that the integrations, scheduler, or autopilot have already been implemented.

## 1. Verified repository baseline

### Runtime and application architecture

- Next.js App Router, React 19 and TypeScript 5.
- Prisma ORM and Prisma Client are pinned to 6.19.3.
- The primary application database is SQLite.
- Public APIs are implemented as Next.js Route Handlers with a server service layer under `src/server/services`.
- Authentication uses the existing signed HMAC-SHA256 HTTP-only session cookie in `src/server/session.ts`.
- Role checks are enforced server-side. The existing admin roles are `ADMIN` and `SUPER_ADMIN`; the UI also has a restricted `AGENT` support workspace.
- Zod request parsing, audit logging, and an in-process sliding-window rate limiter already exist.
- The deployment path targets a Linux standalone bundle on cPanel. `scripts/production-bootstrap.cjs` contains safety-backed-up, additive SQLite schema bootstrap logic. Production deployment must not rely on running Prisma migrations or `db push` on the host.

### Existing SEO functionality — preserve and extend

The repository already contains:

- Dynamic database-backed `src/app/sitemap.ts` and `src/app/robots.ts`.
- Canonical metadata, Open Graph/Twitter metadata and JSON-LD builders.
- Indexability gates for published listings, articles, CMS pages, cities and verified regions.
- Local landing pages and internal links for Mashhad and target regions.
- Admin SEO settings for default title/description, keywords, Google site verification and OG image.
- A live-server SEO validation script: `scripts/test-seo.mjs`, exposed as `npm run test:seo`.

The existing indexability rules are business-critical. In particular, thin or unverified region pages must not become indexable just because an automated process generated text. The autopilot must call or reuse the existing rules instead of implementing a second, conflicting sitemap/indexability policy.

### Existing analytics versus missing Google integrations

The current admin dashboard reads first-party records such as `PropertyView`, listing creation and contact clicks through `src/server/services/stats.ts`. These are useful application metrics, but they are **not** Search Console impressions/clicks and they are **not** GA4 organic sessions or conversions.

Repository inspection found no implementation of:
- Google Search Console Search Analytics / URL Inspection API clients.
- Google Analytics 4 Data API client.
- PageSpeed Insights API client.
- A daily SEO scheduler or scheduled GitHub Actions workflow.
- An AI SEO admin section, recommendation history, action approval history or SEO rollback history.

The existing `GOOGLE_SITE_VERIFICATION` variable and `seo.googleVerification` setting are verification metadata only; they do not authorize API access or retrieve Search Console data.

### Existing automation and operational constraints

- `src/instrumentation.ts` starts the existing messenger-bot runner.
- `src/server/bots/runner.ts` performs bot delivery and hourly application maintenance sweeps. It is not an SEO scheduler.
- GitHub Actions currently validates the Next.js app and legacy NestJS backend on pushes/PRs; the latest run observed for the inspected main commit completed successfully.
- The workflow does not currently have a `schedule` trigger.
- The existing rate limiter is process-local and documented for a single Node process; it is not a distributed lock.
- The current live website, robots and sitemap endpoints could not be reached from the audit environment because DNS resolution failed. No live-production HTTP status or current Google ranking is asserted here.

## 2. Implementation principles

1. **Read-only first.** The first operational release collects evidence and creates findings. It does not rewrite public metadata, canonicals, robots, redirects, URLs, listing content or sitemap rules.
2. **Real data only.** Google metrics must come from the corresponding official API. First-party view/contact counts must remain separately labelled.
3. **No fabricated property facts.** Content suggestions may use only known listing fields. Unknown price, deed, dimensions, amenities, location or distances must remain unknown.
4. **Preserve SEO gates.** Reuse the current indexability functions, region verification and inventory thresholds.
5. **Idempotent jobs.** Every daily job has a deterministic business key (date + job kind), with a database uniqueness guarantee. Retries must not duplicate completed runs or findings.
6. **Bounded workload.** Use a crawl concurrency limit, request timeout, page cap, URL allowlist, response-size cap and API quota budget. Prioritize important public URLs.
7. **Approval and rollback.** Any write action records before/after snapshots and an actor. High-risk changes remain approval-only.
8. **cPanel-safe scheduling.** Prefer cPanel Cron Jobs calling an authenticated internal endpoint. Do not add a permanently running SEO interval to Next.js instrumentation. If Cron Jobs are unavailable on the account, use an external scheduler as a documented fallback.
9. **No paid service by default.** Do not activate a paid SEO vendor or a paid AI/model integration without explicit owner approval.
10. **No merge or production rollout by automation.** The branch and PR remain separate from `main`; no automatic merge or production deployment is part of this work.

## 3. Proposed architecture

### A. Data collection adapters

| Adapter | Data | Minimum access |
|---|---|---|
| Search Console | Query/page clicks, impressions, CTR, average position, sitemap status and supported URL inspection results | OAuth read-only scope |
| GA4 Data API | Organic sessions/users, landing pages, engagement and configured conversion events | Analytics read-only scope |
| PageSpeed Insights | Mobile/desktop Lighthouse opportunities and available field data | Server-side API request; optional API key for quota management |
| Site crawler | HTTP status, title, description, canonical, robots, H1, internal links, image alt, structured-data parse errors | Same-origin public URLs only |
| Application database | Published listing facts, region verification, CMS/article content and first-party contact/listing events | Existing Prisma access |

Adapters return normalized, timestamped observations. A failed provider must be recorded as unavailable and must not silently become zero traffic or zero errors.

### B. Analysis and issue lifecycle

- Compare stable rolling periods (for example, 28 complete days against the preceding 28 complete days) rather than reacting to a single day.
- Respect provider data freshness and keep the latest incomplete days out of trend decisions.
- Use minimum sample thresholds; do not label a low-volume query as a reliable CTR opportunity.
- Give every finding a stable fingerprint, source, URL/entity, first/last-seen timestamps, evidence snapshot, confidence and recommended next step.
- Track finding state as open, accepted, dismissed, snoozed or resolved.
- Reconcile issues after every run so resolved issues do not remain permanently active.

Initial deterministic findings should cover crawlability, metadata, canonical consistency, sitemap inclusion, internal links, broken internal links, alt text, schema parsing and available performance observations. Google-data findings are enabled only after the relevant provider connection is verified.

### C. Priority model

The displayed 0–100 score is an internal work-priority score, never a Google ranking or guarantee.

Proposed components:
- Search/business impact: 0–30
- Evidence strength and confidence: 0–25
- Number/importance of affected URLs: 0–20
- Business relevance to listing/contact goals: 0–15
- Remediation effort: 0–10
- Apply an explicit risk penalty before final sorting.

Every score must show the inputs and a human-readable explanation. A finding with weak evidence must not outrank a confirmed critical crawl failure merely because it mentions a high-volume keyword.

### D. Credentials and Google OAuth

- Google client credentials and encryption keys are environment-only server secrets.
- Use the minimum read-only scopes required by each provider.
- Store refresh tokens only as authenticated ciphertext (AES-256-GCM) using a dedicated environment encryption key. Never return tokens or ciphertext through the general settings endpoint.
- Validate OAuth state, redirect URI and callback origin. Rotate/revoke credentials through an explicit admin operation.
- Keep token refresh, provider errors, quota errors and connection health in a server-side integration service.
- Do not expose Google credentials or provider tokens to client bundles, logs, analytics payloads or Git.

### E. Persistence and SQLite compatibility

Add dedicated tables for:
- SEO audit runs (trigger, idempotency key, status, timestamps, provider outcomes, summary).
- Findings and run-specific evidence occurrences.
- Proposed/performed actions (risk level, status, before/after snapshots, approval actor, execution and rollback timestamps).
- Provider connection metadata, with token material encrypted separately.

Prisma schema changes must have matching, additive, idempotent SQLite bootstrap DDL in `scripts/production-bootstrap.cjs`. Before any production schema change, preserve the current backup/verification safety model. No table drops, data rewrites or replacement of `db/custom.db`.

### F. API and admin UI

Proposed route boundaries:
- `GET /api/admin/seo-autopilot`: dashboard summary, findings, runs and integrations; requires `ADMIN` or `SUPER_ADMIN`.
- `POST /api/admin/seo-autopilot`: validated manual run, settings changes, finding dismissal and approval/rejection actions; role-checked server-side.
- `POST /api/internal/seo-autopilot/run`: cron-only endpoint authenticated by a dedicated high-entropy secret, constant-time comparison and a database idempotency key. It is not a public admin endpoint.
- Admin UI route `/admin/seo-autopilot`, linked from the existing AdminView and hidden from non-admin roles.

The UI must distinguish measured provider data, first-party application data, inferred findings and AI-generated suggestions.

### G. Scheduling

Preferred cPanel Cron design:
- One daily invocation at a host-configured local time.
- The cron invokes the internal authenticated endpoint.
- The endpoint creates or claims a unique daily run record before doing any work.
- A stale-running recovery policy handles a process killed midway.
- Manual runs use a separate trigger key and the same concurrency lock.
- Show last successful run, last attempted run, next configured run and provider failures in the admin UI.

Do not infer the host timezone or assume Cron is enabled until the cPanel account is checked. An external scheduler is the fallback; the application must not depend on a Node timer surviving restarts.

## 4. Delivery phases

### Phase 0 — completed in this branch
- Repository audit.
- Existing SEO, analytics, authentication, settings, database bootstrap, CI and hosting constraints recorded.
- Architecture and risk boundaries documented.

### Phase 1 — core, first executable release (in progress)

**Implemented in the current branch:**
- Deterministic HTML audit rules for HTTP status, title, description, canonical, noindex in sitemap, H1, image alt and JSON-LD parse errors.
- Stable SHA-256 finding fingerprinting that ignores query parameters and fragments.
- Explainable 0–100 internal priority scoring with input bounds and a separate risk penalty.
- Bounded, read-only sitemap crawler with same-origin URL filtering, manual redirect handling, sitemap-index support, URL/concurrency/time/response-size limits.
- Independent tests for the rule engine, scoring, fingerprints and crawler; the commands are wired into GitHub Actions.

**Still remaining in Phase 1:**
- Additive Prisma schema + production bootstrap + backup/idempotency tests.
- Persist audit runs, findings, evidence and action lifecycle.
- Admin-only API and the findings/runs UI.
- Manual execution and a secure Cron endpoint with a database lock.
- No automatic writes to public pages.

### Phase 2 — Search Console
- OAuth connect/callback, encrypted token storage and refresh.
- Search Analytics, sitemap and quota-aware URL inspection adapters.
- Stable-period query/page comparisons and CTR/decline opportunity findings.

### Phase 3 — GA4 and conversion measurement
- GA4 read-only Data API adapter.
- Audit existing event instrumentation and define truthful conversion events for phone/contact clicks and listing submission.
- Keep GA4 metrics separate from first-party database counts until validated.

### Phase 4 — PageSpeed and automated recommendations
- Mobile/desktop PSI collection with quotas and URL prioritization.
- Content/meta/internal-link suggestions grounded in listing/CMS data.
- Optional AI writing suggestions through the existing AI provider only when available and approved; publishing remains manual.

### Phase 5 — safe actions, approval and rollback
- Action proposals, diff preview, approval/rejection and immutable audit trail.
- Only allowlisted low-risk changes may be auto-applied, behind a feature flag and rollback snapshot.
- Canonical, robots, sitemap, redirects, URL changes, noindex, deletion and public AI content always require admin confirmation.

## 5. Initial file map

| Area | Expected files |
|---|---|
| Database | `prisma/schema.prisma`, `scripts/production-bootstrap.cjs`, dedicated bootstrap regression tests |
| SEO engine | `src/server/seo-autopilot/*` |
| Provider adapters | `src/server/seo-autopilot/providers/*` |
| API | `src/app/api/admin/seo-autopilot/route.ts`, `src/app/api/internal/seo-autopilot/run/route.ts` |
| Admin UI | `src/views/admin/SeoAutopilot.tsx`, `src/views/AdminView.tsx` |
| Scheduling | cPanel cron instructions in `docs/seo-autopilot-deploy.md`, `.env.example` |
| Tests | deterministic rule/scoring tests, SQLite bootstrap/idempotency tests, API auth/role tests, crawler fixture tests |

Existing files such as `src/app/sitemap.ts`, `src/app/robots.ts`, `src/lib/seo.ts`, `src/server/seoIndexability.ts`, `src/server/services/stats.ts` and existing settings/session services should be reused, not replaced.

## 6. Required environment configuration (names only; no secrets)

Planned variables, added only when their phase is implemented:

```dotenv
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
SEO_OAUTH_ENCRYPTION_KEY=
SEO_AUTOPILOT_CRON_SECRET=
GOOGLE_SEARCH_CONSOLE_SITE_URL=https://www.vilasento.ir/
GA4_PROPERTY_ID=
PAGESPEED_API_KEY=
SEO_AUTOPILOT_ENABLED=false
```

The example file must contain placeholders only. Actual credentials must be configured in the hosting environment after the code is reviewed.

## 7. Validation gates

A phase is not complete until its actual checks run:
- `npm run typecheck`
- `npm run lint`
- `npm run build`
- Existing `npm run test:seo` against a running server (it must be added to CI explicitly).
- New unit/integration tests for provider errors, authorization, idempotency, bootstrap backup, action approval and rollback.
- A Linux standalone build and cPanel-compatible startup check.
- No test result or Google performance/ranking outcome is claimed without evidence.

The latest observed GitHub Actions run on the inspected `main` commit was successful. That is a baseline result, not a result for the new autopilot code.

## 8. Explicitly out of scope without owner approval

- Activating paid third-party SEO/AI services.
- Auto-publishing AI content.
- Automatic canonical/robots/sitemap/redirect/noindex changes.
- URL restructuring or deleting listings/content.
- Production database replacement, schema-destructive migration or deployment.
- Merging this branch into `main`.
