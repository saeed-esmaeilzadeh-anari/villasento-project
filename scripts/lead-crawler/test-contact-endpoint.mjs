import assert from "node:assert/strict";
import { fetchDivarPhones } from "./lib/divar.mjs";

const originalFetch = globalThis.fetch;
const token = "waW8IgJL";
const contactUuid = "test-contact-uuid";
const cookie = "sAccessToken=redacted-test-value";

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
    const result = await callback(() => request);
    return { result, request };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// No cookie / no contact UUID must not make a network request.
{
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("unexpected fetch"); };
  try {
    assert.equal((await fetchDivarPhones(token, contactUuid, "")).reason, "login_required");
    assert.equal((await fetchDivarPhones(token, "", cookie)).reason, "no_contact");
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// The request must match the observed Divar contract: POST + contact_uuid only,
// with per-ad Origin/Referer supplied through httpPostJson's headers option.
{
  const { result, request } = await withMockResponse(404, { type: "CONTACT_NOT_FOUND" }, async () =>
    fetchDivarPhones(token, contactUuid, cookie)
  );
  assert.equal(result.reason, "contact_not_found");
  assert.deepEqual(JSON.parse(request.options.body), { contact_uuid: contactUuid });
  assert.equal(request.options.method, "POST");
  assert.equal(request.url, `https://api.divar.ir/v8/postcontact/web/contact_info_v2/${token}`);
  assert.equal(request.options.headers.Cookie, cookie);
  assert.equal(request.options.headers.Origin, "https://divar.ir");
  assert.equal(request.options.headers.Referer, `https://divar.ir/v/${token}`);
  assert.equal(request.options.headers.Accept, "application/json");
}

// Session and ad states are not collapsed into a generic error.
{
  const expired = await withMockResponse(401, {}, () => fetchDivarPhones(token, contactUuid, cookie));
  assert.equal(expired.result.reason, "session_expired");

  const loginRequired = await withMockResponse(403, { type: "LOGIN_REQUIRED" }, () =>
    fetchDivarPhones(token, contactUuid, cookie)
  );
  assert.equal(loginRequired.result.reason, "login_required");

  const unavailable = await withMockResponse(410, {}, () => fetchDivarPhones(token, contactUuid, cookie));
  assert.equal(unavailable.result.reason, "ad_unavailable");
}

// Successful responses still extract the phone from the Divar widget payload.
{
  const ok = await withMockResponse(200, {
    widget_list: [
      { widget_type: "UNEXPANDABLE_ROW", data: { title: "شماره موبایل", value: "09123456789" } },
    ],
  }, () => fetchDivarPhones(token, contactUuid, cookie));
  assert.equal(ok.result.reason, "ok");
  assert.deepEqual(ok.result.phones, ["09123456789"]);
}

console.log("✅ Divar contact endpoint tests passed (request contract, 401/403/404/410, success).");
