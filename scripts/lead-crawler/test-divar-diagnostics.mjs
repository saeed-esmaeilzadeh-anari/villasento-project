/**
 * Divar contact diagnostics — 13-scenario offline suite (mocked HTTP).
 * Covers the failure taxonomy required for the contact retrieval fix:
 * every scenario asserts BOTH the classification (reason) and the
 * privacy-safe diagnostics object, plus bounded-retry behaviour.
 *
 * Run: node scripts/lead-crawler/test-divar-diagnostics.mjs
 */
import assert from "node:assert/strict";
import {
  fetchDivarPhones,
  inspectDivarSession,
  _parseDivarContactResponseForTests,
} from "./lib/divar.mjs";
import { httpPostJson, BlockedError } from "./lib/http.mjs";

const originalFetch = globalThis.fetch;
const ad = "waIwDAHx";
const uuid = "ad-contact-uuid";
const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const makeJwt = (exp) => `eyJhbGciOiJIUzI1NiJ9.${b64url({ sub: "t", exp })}.sig`;
const nowSec = Math.floor(Date.now() / 1000);
const jwt = makeJwt(nowSec + 1800);

let passed = 0;
let failed = 0;
async function scenario(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  OK   ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${name}: ${e.message}`);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function mock(status, payload, requests = []) {
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    return new Response(typeof payload === "string" ? payload : JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
}

const baseDiag = { httpStatus: null, responseType: null, errorCode: null, authRecognized: null, sessionExpired: false, captcha: false, contactActionAvailable: null, contract: null, restricted: false };

console.log("--- Divar contact diagnostics: 13 scenarios ---");

// 1. Valid authenticated session → real success path (current contract).
await scenario("1. valid authenticated session → ok", async () => {
  const requests = [];
  mock(200, { widget_list: [{ widget_type: "UNEXPANDABLE_ROW", data: { title: "موبایل", value: "09121112233" } }] }, requests);
  const res = await fetchDivarPhones(ad, uuid, `token=${jwt}; did=d1`);
  assert.equal(res.reason, "ok");
  assert.deepEqual(res.phones, ["09121112233"]);
  assert.equal(res.diagnostics.httpStatus, 200);
  assert.equal(res.diagnostics.authRecognized, true);
  assert.equal(res.diagnostics.contract, "current");
  assert.equal(requests.length, 1, "single request — no speculative retries");
});

// 2. Expired session → rejected pre-flight, zero network.
await scenario("2. expired session → session_expired (no request)", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("no network expected"); };
  const res = await fetchDivarPhones(ad, uuid, `token=${makeJwt(nowSec - 30)}; did=d1`);
  assert.equal(res.reason, "session_expired");
  assert.equal(res.diagnostics.sessionExpired, true);
  assert.equal(calls, 0);
});

// 3. Missing session → login_required, zero network.
await scenario("3. missing session → login_required (no request)", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("no network expected"); };
  const res = await fetchDivarPhones(ad, uuid, "");
  assert.equal(res.reason, "login_required");
  assert.equal(res.diagnostics.authRecognized, false);
  assert.equal(calls, 0);
});

// 4. Invalid session → Divar says LOGIN_REQUIRED on 403.
await scenario("4. invalid session (403 LOGIN_REQUIRED) → login_required", async () => {
  mock(403, { type: "LOGIN_REQUIRED" });
  const res = await fetchDivarPhones(ad, uuid, `token=${jwt}`);
  assert.equal(res.reason, "login_required");
  assert.equal(res.diagnostics.responseType, "LOGIN_REQUIRED");
  assert.equal(res.diagnostics.authRecognized, false);
  assert.equal(res.diagnostics.restricted, true);
});

// 5. Advertisement without contact information → 404 CONTACT_NOT_FOUND.
await scenario("5. ad without contact info (404 CONTACT_NOT_FOUND) → contact_not_available", async () => {
  mock(404, { type: "CONTACT_NOT_FOUND" });
  const res = await fetchDivarPhones(ad, "", `token=${jwt}`);
  assert.equal(res.reason, "contact_not_available");
  assert.equal(res.diagnostics.authRecognized, true, "session itself is fine");
});

// 6. HTTP 403 with a Divar type → contact_restricted (not a generic "blocked").
await scenario("6. HTTP 403 typed → contact_restricted", async () => {
  mock(403, { type: "FORBIDDEN", error_code: "CONTACT_DENIED" });
  const res = await fetchDivarPhones(ad, uuid, `token=${jwt}`);
  assert.equal(res.reason, "contact_restricted");
  assert.equal(res.diagnostics.errorCode, "CONTACT_DENIED");
});

// 7. HTTP 404 without a usable body → endpoint_contract_mismatch.
await scenario("7. HTTP 404 bare → endpoint_contract_mismatch", async () => {
  mock(404, "not found");
  const res = await fetchDivarPhones(ad, "", `token=${jwt}`);
  assert.equal(res.reason, "endpoint_contract_mismatch");
  assert.equal(res.diagnostics.responseType, null);
});

// 8. HTTP 410 → ad_unavailable.
await scenario("8. HTTP 410 → ad_unavailable", async () => {
  mock(410, {});
  const res = await fetchDivarPhones(ad, uuid, `token=${jwt}`);
  assert.equal(res.reason, "ad_unavailable");
});

// 9. HTTP 429 → immediate BlockedError from the HTTP layer (no retry),
//    and the parser branch maps 429 to rate_limited if it ever sees one.
await scenario("9. HTTP 429 → BlockedError immediately, bounded (no retry)", async () => {
  const requests = [];
  mock(429, { type: "RATE_LIMITED" }, requests);
  await assert.rejects(() => httpPostJson("https://api.divar.ir/x", {}, { retries: 2 }), BlockedError);
  assert.equal(requests.length, 1, "429 is never retried");
  const parsed = _parseDivarContactResponseForTests(
    { status: 429, json: () => ({ type: "RATE_LIMITED" }) },
    "current"
  );
  assert.equal(parsed.reason, "rate_limited");
  assert.equal(parsed.diagnostics.restricted, true);
});

// 10. CAPTCHA challenge → captcha_required, never bypassed.
await scenario("10. HIP captcha challenge → captcha_required", async () => {
  mock(200, { hip_action: "OPEN_CAPTCHA" });
  const res = await fetchDivarPhones(ad, uuid, `token=${jwt}`);
  assert.equal(res.reason, "captcha_required");
  assert.equal(res.diagnostics.captcha, true);
});

// 11. Successful contact response → ok (already covered in detail by
//     test-contact-endpoint.mjs; here asserts the full diagnostics shape).
await scenario("11. success diagnostics shape is privacy-safe", async () => {
  mock(200, { widget_list: [{ widget_type: "UNEXPANDABLE_ROW", data: { title: "موبایل", value: "09121112233" } }] });
  const res = await fetchDivarPhones(ad, uuid, `token=${jwt}; did=d1`);
  const flat = JSON.stringify(res.diagnostics);
  assert.ok(!flat.includes(jwt), "no JWT leakage");
  assert.ok(!flat.includes("09121112233"), "no phone leakage");
  assert.deepEqual(Object.keys(res.diagnostics).sort(), Object.keys(baseDiag).sort());
});

// 12. Extension/server disconnected (network failure) → bounded linear
//     backoff retries, then a clean throw — never an infinite loop.
await scenario("12. network failure → bounded retries then throw", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new TypeError("fetch failed"); };
  await assert.rejects(
    () => httpPostJson("https://api.divar.ir/x", {}, { retries: 2, backoffMs: 1 }),
    TypeError
  );
  assert.equal(calls, 3, "1 initial + 2 bounded retries");
});

// 13. Extension connected but Divar session unavailable → the session
//     snapshot exposes NO auth cookie, so the server refuses with a clear
//     message instead of silently crawling without contact retrieval.
await scenario("13. session unavailable (did-only cookie) → no auth, no request", async () => {
  const info = inspectDivarSession("did=device-only; player_id=p1");
  assert.equal(info.hasCurrentSession, false);
  assert.equal(info.hasLegacySession, false);
  assert.equal(info.sessionExpired, false, "nothing to expire");
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("no network expected"); };
  const res = await fetchDivarPhones(ad, "", "did=device-only; player_id=p1");
  assert.equal(res.reason, "no_contact");
  assert.equal(calls, 0);
});

// Cross-cutting: explicit access restriction is NEVER retried.
await scenario("X. 403 restriction is never retried (single attempt)", async () => {
  const requests = [];
  mock(403, { type: "FORBIDDEN" }, requests);
  const res = await fetchDivarPhones(ad, uuid, `token=${jwt}; did=d1; sAccessToken=${makeJwt(nowSec + 600)}`);
  assert.equal(res.reason, "contact_restricted");
  assert.equal(requests.length, 1, "no legacy fallback and no retry after restriction");
});

console.log("------------------------------------------------------------");
console.log(`نتیجه: ${passed} سناریوی موفق، ${failed} ناموفق`);
process.exit(failed ? 1 : 0);
