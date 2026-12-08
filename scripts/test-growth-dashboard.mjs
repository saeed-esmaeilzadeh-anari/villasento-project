import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const [adminView, growthView, tracker, callback, trackRoute, goRoute, instrumentation, bootstrap] =
  await Promise.all([
    read("../src/views/AdminView.tsx"),
    read("../src/views/admin/GrowthEngine.tsx"),
    read("../src/components/analytics/GrowthFunnelTracker.tsx"),
    read("../src/app/api/growth/google/callback/route.ts"),
    read("../src/app/api/growth/track/route.ts"),
    read("../src/app/go/[code]/route.ts"),
    read("../src/instrumentation.ts"),
    read("../scripts/production-bootstrap.cjs"),
  ]);

// ── admin menu + dashboard shell ──
assert.match(adminView, /رشد هوشمند ویلاسنتو/, "the Persian admin menu item must exist");
assert.match(adminView, /GrowthEngineSection/, "the growth section must be rendered");
assert.match(growthView, /رشد هوشمند ویلاسنتو/, "the dashboard title must be Persian");
assert.match(growthView, /api\/admin\/growth/, "the dashboard must read the growth admin API");
assert.match(growthView, /در دسترس نیست/, "unavailable metrics must be labeled honestly");

// ── privacy-first client tracker ──
assert.match(tracker, /SEARCH_USED/, "the tracker sends the aggregated search event");
assert.match(tracker, /sendBeacon|keepalive/, "fire-and-forget delivery");
assert.match(tracker, /sessionStorage/, "per-session dedupe");
assert.doesNotMatch(tracker, /localStorage|document\.cookie|userId|ip\b/, "no PII, no persistence beyond session dedupe");

// ── OAuth callback: hash-routed return, admin-only, signed state ──
assert.match(callback, /\/#\/admin\/growth/, "returns to the hash-routed admin panel");
assert.match(callback, /verifyOAuthState/, "verifies the signed state (CSRF)");
assert.match(callback, /ADMIN/, "admin-only callback");
assert.doesNotMatch(callback, /access_token/, "tokens never appear in URLs");

// ── public endpoints: aggregated only, no PII ──
assert.match(trackRoute, /SEARCH_USED/, "accepts the funnel event kinds");
assert.match(trackRoute, /limitOrThrow/, "rate-limited per IP");
assert.match(trackRoute, /recordFunnelEvent/, "aggregated per-day counter");
assert.doesNotMatch(trackRoute, /propertyId|userId|ipHash/, "accepts no identifiable payload");
assert.match(goRoute, /resolveShareClick/, "share redirect counts clicks");
assert.match(goRoute, /302/, "redirects to the real target");

// ── scheduler wiring ──
assert.match(instrumentation, /registerGrowthScheduler/, "the growth scheduler arms from instrumentation");
assert.match(bootstrap, /ensureGrowthEngineSchema/, "the bootstrap wires the growth schema phase");
assert.match(bootstrap, /pre-ai-growth-engine-v1/, "the safety backup tag exists");
assert.match(bootstrap, /GrowthGoogleConnection/, "bootstrap creates the connection table");
assert.match(bootstrap, /PropertyImage[\s\S]*alt[\s\S]*TEXT NOT NULL DEFAULT ''/, "alt column is add-only with a default");

console.log("AI Growth Engine dashboard/integration contract tests passed.");
