import assert from "node:assert/strict";
import { fetchDivarPhones, inspectDivarSession } from "./lib/divar.mjs";

const originalFetch = globalThis.fetch;
const postToken = "ga6iG-6u";
const contactUuid = "test-contact-uuid";
const legacyCookie = "sAccessToken=legacy-session-jwt; player_id=legacy-player";
const currentCookie = "token=current-session-jwt; did=device-id-123; sAccessToken=legacy-session-jwt; player_id=legacy-player";

// Deterministic JWT helpers (header.payload.signature, base64url).
const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const makeJwt = (exp) => `eyJhbGciOiJIUzI1NiJ9.${b64url({ sub: "x", exp })}.sig`;
const nowSec = Math.floor(Date.now() / 1000);
const liveJwt = makeJwt(nowSec + 3600);
const expiredJwt = makeJwt(nowSec - 60);
const liveCookie = `token=${liveJwt}; did=device-1; sAccessToken=${makeJwt(nowSec + 7200)}; sFrontToken=42; player_id=p1`;

async function withMockResponse(status, payload, callback) {
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url: String(url), options };
    return new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const result = await callback();
    return { result, request };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// Missing session must not make a network request.
{
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("unexpected fetch"); };
  try {
    assert.equal((await fetchDivarPhones(postToken, contactUuid, "")).reason, "login_required");
    assert.equal((await fetchDivarPhones(postToken, "", legacyCookie)).reason, "no_contact");
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// A JWT whose exp has passed is rejected BEFORE any network request.
{
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("no network expected"); };
  try {
    const expiredCookie = `token=${expiredJwt}; did=device-1`;
    const res = await fetchDivarPhones(postToken, contactUuid, expiredCookie);
    assert.equal(res.reason, "session_expired");
    assert.equal(res.diagnostics.sessionExpired, true);
    assert.equal(res.diagnostics.httpStatus, null, "no HTTP exchange happened");
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// Current Divar session: token + did cookies, Authorization: Basic JWT, empty body.
{
  const { result, request } = await withMockResponse(200, {
    widget_list: [{ widget_type: "UNEXPANDABLE_ROW", data: { title: "شماره موبایل", value: "09123456789" } }],
  }, () => fetchDivarPhones(postToken, "", currentCookie));
  assert.equal(result.reason, "ok");
  assert.deepEqual(result.phones, ["09123456789"]);
  assert.equal(result.diagnostics.httpStatus, 200);
  assert.equal(result.diagnostics.authRecognized, true);
  assert.equal(result.diagnostics.contract, "current");
  assert.equal(request.options.method, "POST");
  assert.equal(request.url, "https://api.divar.ir/v8/postcontact/web/contact_info_v2/" + postToken);
  assert.deepEqual(JSON.parse(request.options.body), {});
  assert.equal(request.options.headers.Cookie, currentCookie);
  assert.equal(request.options.headers.Authorization, "Basic current-session-jwt");
  assert.equal(request.options.headers.Origin, "https://divar.ir");
  assert.equal(request.options.headers.Referer, "https://divar.ir/v/" + postToken);
  assert.equal(request.options.headers.Accept, "application/json");
}

// If the current token/did contract returns 404, retry exactly once using
// this same browser session's documented sAccessToken + contact_uuid contract.
{
  const requests = [];
  let call = 0;
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    call += 1;
    if (call === 1) {
      return new Response(JSON.stringify({ type: "CONTACT_NOT_FOUND" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({
      widget_list: [{ widget_type: "UNEXPANDABLE_ROW", data: { title: "شماره موبایل", value: "09125556677" } }],
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const result = await fetchDivarPhones(postToken, contactUuid, currentCookie);
    assert.equal(result.reason, "ok");
    assert.deepEqual(result.phones, ["09125556677"]);
    assert.equal(result.diagnostics.contract, "legacy", "final diagnostics describe the answered contract");
    assert.equal(requests.length, 2, "one compatibility retry only");
    assert.deepEqual(JSON.parse(requests[0].options.body), {});
    assert.equal(requests[0].options.headers.Authorization, "Basic current-session-jwt");
    assert.deepEqual(JSON.parse(requests[1].options.body), { contact_uuid: contactUuid });
    assert.equal(requests[1].options.headers.Cookie, "sAccessToken=legacy-session-jwt; player_id=legacy-player");
    assert.equal(requests[1].options.headers.Authorization, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// Legacy session cookies retain the older contact_uuid request.
{
  const { result, request } = await withMockResponse(404, { type: "CONTACT_NOT_FOUND" }, () =>
    fetchDivarPhones(postToken, contactUuid, legacyCookie)
  );
  assert.equal(result.reason, "contact_not_available");
  assert.deepEqual(JSON.parse(request.options.body), { contact_uuid: contactUuid });
  assert.equal(request.options.headers.Cookie, legacyCookie);
  assert.equal(request.options.headers.Authorization, undefined);
}

// Status/type mapping stays specific and uses the real response payload.
{
  const expired = await withMockResponse(401, {}, () => fetchDivarPhones(postToken, contactUuid, currentCookie));
  assert.equal(expired.result.reason, "session_expired");
  assert.equal(expired.result.diagnostics.authRecognized, false);

  const loginRequired = await withMockResponse(403, { type: "LOGIN_REQUIRED" }, () =>
    fetchDivarPhones(postToken, contactUuid, currentCookie)
  );
  assert.equal(loginRequired.result.reason, "login_required");
  assert.equal(loginRequired.result.diagnostics.responseType, "LOGIN_REQUIRED");

  const restricted = await withMockResponse(403, { type: "FORBIDDEN", error_code: "ACCESS_DENIED" }, () =>
    fetchDivarPhones(postToken, contactUuid, currentCookie)
  );
  assert.equal(restricted.result.reason, "contact_restricted");
  assert.equal(restricted.result.diagnostics.errorCode, "ACCESS_DENIED");
  assert.equal(restricted.result.diagnostics.restricted, true);

  const unknown403 = await withMockResponse(403, "blocked-by-waf", () =>
    fetchDivarPhones(postToken, contactUuid, currentCookie)
  );
  assert.equal(unknown403.result.reason, "unknown_access_denied");

  const captcha = await withMockResponse(200, { hip_action: "SHOW" }, () =>
    fetchDivarPhones(postToken, contactUuid, currentCookie)
  );
  assert.equal(captcha.result.reason, "captcha_required");
  assert.equal(captcha.result.diagnostics.captcha, true);

  const notAvailable = await withMockResponse(404, { type: "CONTACT_NOT_FOUND" }, () =>
    fetchDivarPhones(postToken, "", currentCookie)
  );
  assert.equal(notAvailable.result.reason, "contact_not_available");

  const unavailable = await withMockResponse(410, {}, () => fetchDivarPhones(postToken, contactUuid, currentCookie));
  assert.equal(unavailable.result.reason, "ad_unavailable");
}

// Diagnostics are privacy-safe: they never embed the cookie, JWT or a phone.
{
  const { result } = await withMockResponse(200, {
    widget_list: [{ widget_type: "UNEXPANDABLE_ROW", data: { title: "شماره موبایل", value: "09123456789" } }],
  }, () => fetchDivarPhones(postToken, "", currentCookie));
  const serialized = JSON.stringify(result.diagnostics);
  for (const secret of ["current-session-jwt", "legacy-session-jwt", "device-id-123", "09123456789", "Cookie", "Authorization"]) {
    assert.ok(!serialized.includes(secret), `diagnostics must not contain ${secret}`);
  }
  assert.deepEqual(Object.keys(result.diagnostics).sort(), [
    "authRecognized", "captcha", "contactActionAvailable", "contract",
    "errorCode", "httpStatus", "responseType", "restricted", "sessionExpired",
  ]);
}

// inspectDivarSession: expiry timing only — never any cookie value.
{
  const info = inspectDivarSession(liveCookie);
  assert.equal(info.hasCurrentSession, true);
  assert.equal(info.hasLegacySession, true);
  assert.equal(info.hasDid, true);
  assert.equal(info.sessionExpired, false);
  assert.ok(info.sessionExpiresInSeconds > 3500 && info.sessionExpiresInSeconds <= 3600);
  const serialized = JSON.stringify(info);
  assert.ok(!serialized.includes(liveJwt.slice(0, 20)), "JWT value must never appear in session info");
  const expired = inspectDivarSession(`token=${expiredJwt}`);
  assert.equal(expired.sessionExpired, true);
  assert.equal(expired.sessionExpiresInSeconds <= 0, true);
}

console.log("✅ Divar contact endpoint tests passed (current/legacy auth, request bodies, headers, pre-flight expiry, 401/403/404/410/captcha mapping, privacy-safe diagnostics).");
