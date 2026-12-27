import assert from "node:assert/strict";
import { fetchSheypoorDetail } from "./lib/sheypoor.mjs";

const originalFetch = globalThis.fetch;
let currentHtml = "";

function listing(id, telephone, extra = {}) {
  return {
    type: "normal",
    id: String(id),
    attributes: {
      title: `آگهی آزمایشی ${id}`,
      url: `https://www.sheypoor.com/mashhad/home-${id}.html`,
      timePassedLabel: "۱ روز پیش",
      price: [{ amount: 150000000000 }],
      location: "مشهد، دانشجو",
      telephone,
      ...extra,
    },
    fullAttributes: [],
    description: "توضیحات آگهی آزمایشی",
  };
}

function setFlightPayload(value) {
  const payload = JSON.stringify(value);
  currentHtml = `<!doctype html><html><body><script>self.__next_f.push([1,${JSON.stringify(payload)}])</script></body></html>`;
}

globalThis.fetch = async () => new Response(currentHtml, {
  status: 200,
  headers: { "Content-Type": "text/html; charset=utf-8" },
});

try {
  // The target id must win over another listing/recommendation on the same page.
  setFlightPayload([
    listing("999999999", "09129999999"),
    listing("470537350", "09120000000"),
  ]);
  const target = await fetchSheypoorDetail(
    "https://www.sheypoor.com/mashhad/home-470537350.html?from=search",
    { expectedAdId: "470537350" }
  );
  assert.equal(target.status, "ok");
  assert.equal(target.row.code, "470537350");
  assert.deepEqual(target.phones, ["09120000000"], "only the requested ad's public detail phone is returned");

  // If the public detail payload still masks the phone, do not reconstruct it.
  setFlightPayload([listing("470537350", "0912***0000")]);
  const masked = await fetchSheypoorDetail(
    "https://www.sheypoor.com/mashhad/home-470537350.html",
    { expectedAdId: "470537350" }
  );
  assert.equal(masked.status, "ok");
  assert.deepEqual(masked.phones, [], "masked number stays unavailable");

  // An unrelated listing is never used as a fallback for a missing target id.
  setFlightPayload([listing("999999999", "09129999999")]);
  const missing = await fetchSheypoorDetail(
    "https://www.sheypoor.com/mashhad/home-470537350.html",
    { expectedAdId: "470537350" }
  );
  assert.equal(missing.status, "error");
  assert.deepEqual(missing.phones, []);
  assert.match(missing.error, /470537350/);

  // No expected ID + multiple listing objects must also fail closed.
  setFlightPayload([
    listing("470537350", "09120000000"),
    listing("999999999", "09129999999"),
  ]);
  const ambiguous = await fetchSheypoorDetail("https://www.sheypoor.com/detail", {});
  assert.equal(ambiguous.status, "error");
  assert.deepEqual(ambiguous.phones, []);

  // A phone explicitly published in a Persian contact attribute is supported.
  setFlightPayload([{
    ...listing("470537350", ""),
    fullAttributes: [{ key: "شماره تماس", value: "09121111111" }],
  }]);
  const fullAttributePhone = await fetchSheypoorDetail(
    "https://www.sheypoor.com/mashhad/home-470537350.html",
    { expectedAdId: "470537350" }
  );
  assert.deepEqual(fullAttributePhone.phones, ["09121111111"]);

  // A public consultant contact serialized beside the matching detail listing
  // is supported; masked listing fields are never expanded or guessed.
  setFlightPayload([
    listing("470537350", "0912***0000"),
    { consultant: { cellphone: "09122222222" } },
  ]);
  const consultantPhone = await fetchSheypoorDetail(
    "https://www.sheypoor.com/mashhad/home-470537350.html",
    { expectedAdId: "470537350" }
  );
  assert.deepEqual(consultantPhone.phones, ["09122222222"]);

  console.log("✅ Sheypoor detail tests passed (exact ad match, public phones, masked values, fail-closed ambiguity).");
} finally {
  globalThis.fetch = originalFetch;
}
