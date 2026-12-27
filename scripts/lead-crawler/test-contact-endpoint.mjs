import assert from "node:assert/strict";
import { fetchDivarPhones } from "./lib/divar.mjs";

const originalFetch = globalThis.fetch;
const postToken = "ga6iG-6u";
const contactUuid = "test-contact-uuid";
const legacyCookie = "sAccessToken=legacy-session-jwt; player_id=legacy-player";
const currentCookie = "token=current-session-jwt; did=device-id-123; sAccessToken=legacy-session-jwt; player_id=legacy-player";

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

// Current Divar session: token + did cookies, Authorization: Basic JWT, empty body.
{
  const { result, request } = await withMockResponse(200, {
    widget_list: [{ widget_type: "UNEXPANDABLE_ROW", data: { title: "شماره موبایل", value: "09123456789" } }],
  }, () => fetchDivarPhones(postToken, "", currentCookie));
  assert.equal(result.reason, "ok");
  assert.deepEqual(result.phones, ["09123456789"]);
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
  assert.equal(result.reason, "contact_endpoint_not_found");
  assert.deepEqual(JSON.parse(request.options.body), { contact_uuid: contactUuid });
  assert.equal(request.options.headers.Cookie, legacyCookie);
  assert.equal(request.options.headers.Authorization, undefined);
}

// Current-session status mapping stays specific.
{
  const expired = await withMockResponse(401, {}, () => fetchDivarPhones(postToken, contactUuid, currentCookie));
  assert.equal(expired.result.reason, "session_expired");

  const loginRequired = await withMockResponse(403, { type: "LOGIN_REQUIRED" }, () =>
    fetchDivarPhones(postToken, contactUuid, currentCookie)
  );
  assert.equal(loginRequired.result.reason, "login_required");

  const unavailable = await withMockResponse(410, {}, () => fetchDivarPhones(postToken, contactUuid, currentCookie));
  assert.equal(unavailable.result.reason, "ad_unavailable");
}

console.log("✅ Divar contact endpoint tests passed (current/legacy auth, request bodies, headers, 401/403/404/410, success).");
