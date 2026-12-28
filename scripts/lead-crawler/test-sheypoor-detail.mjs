import assert from "node:assert/strict";
import { fetchSheypoorDetail, parseSheypoorDetailHtml } from "./lib/sheypoor.mjs";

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

  // The operator's Sheypoor session cookie is passed through to the HTTP layer
  // (never logged, never persisted): Sheypoor renders the FULL phone into the
  // payload for logged-in visitors only (verified live 2026-12 — anonymous
  // pages carry "0905XXX6525" and the reveal button redirects to /session).
  {
    let seenCookie;
    globalThis.fetch = async (_url, options) => {
      seenCookie = options?.headers?.Cookie;
      return new Response(currentHtml, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    };
    setFlightPayload([listing("470537350", "09120000000")]);
    await fetchSheypoorDetail("https://www.sheypoor.com/mashhad/home-470537350.html", {
      expectedAdId: "470537350",
      sheypoorCookie: "sheypoor_session=abc; XSRF-TOKEN=def",
    });
    assert.equal(seenCookie, "sheypoor_session=abc; XSRF-TOKEN=def", "session cookie reaches the HTTP layer");
  }

  // Modern detail payloads may carry the phone under the top-level `phone`
  // field (live-observed): masked values stay unavailable, full values pass.
  {
    setFlightPayload([{
      id: "470537350",
      attributes: {
        title: "آگهی آزمایشی 470537350",
        url: "https://www.sheypoor.com/mashhad/home-470537350.html",
      },
      phone: "0905XXX6525",
    }]);
    const maskedModern = await fetchSheypoorDetail(
      "https://www.sheypoor.com/mashhad/home-470537350.html",
      { expectedAdId: "470537350" }
    );
    assert.equal(maskedModern.status, "ok");
    assert.deepEqual(maskedModern.phones, [], "masked modern phone field stays unavailable");

    setFlightPayload([{
      id: "470537350",
      attributes: {
        title: "آگهی آزمایشی 470537350",
        url: "https://www.sheypoor.com/mashhad/home-470537350.html",
      },
      phone: "09125554433",
    }]);
    const fullModern = await fetchSheypoorDetail(
      "https://www.sheypoor.com/mashhad/home-470537350.html",
      { expectedAdId: "470537350" }
    );
    assert.deepEqual(fullModern.phones, ["09125554433"], "full modern phone field is extracted");
  }

  // React flight artifacts like "$undefined" must never become phone values.
  {
    setFlightPayload([{
      id: "470537350",
      attributes: {
        title: "آگهی آزمایشی 470537350",
        url: "https://www.sheypoor.com/mashhad/home-470537350.html",
      },
      phone: "$undefined",
    }]);
    const artifact = await fetchSheypoorDetail(
      "https://www.sheypoor.com/mashhad/home-470537350.html",
      { expectedAdId: "470537350" }
    );
    assert.deepEqual(artifact.phones, [], "React $undefined artifact is not a phone");
  }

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
  const missing = parseSheypoorDetailHtml(currentHtml, {
    adUrl: "https://www.sheypoor.com/mashhad/home-470537350.html",
    expectedAdId: "470537350",
  });
  assert.equal(missing.status, "error");
  assert.deepEqual(missing.phones, []);
  assert.match(missing.error, /470537350/);

  // No expected ID + multiple listing objects must also fail closed.
  setFlightPayload([
    listing("470537350", "09120000000"),
    listing("999999999", "09129999999"),
  ]);
  const ambiguous = parseSheypoorDetailHtml(currentHtml, { adUrl: "https://www.sheypoor.com/detail" });
  assert.equal(ambiguous.status, "error");
  assert.deepEqual(ambiguous.phones, []);

  // With no id in the URL, one identifiable listing can be accepted; two
  // listings remain ambiguous and must not be cross-attributed.
  setFlightPayload([listing("470537350", "09123334455")]);
  const uniqueWithoutUrlId = parseSheypoorDetailHtml(currentHtml, { adUrl: "https://www.sheypoor.com/detail" });
  assert.equal(uniqueWithoutUrlId.status, "ok");
  assert.equal(uniqueWithoutUrlId.row.code, "470537350");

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

  // A consultant object beside the target listing is not enough to prove
  // that the contact belongs to this ad; never attach an adjacent phone.
  setFlightPayload([
    listing("470537350", "0912***0000"),
    { consultant: { cellphone: "09122222222" } },
  ]);
  const consultantPhone = await fetchSheypoorDetail(
    "https://www.sheypoor.com/mashhad/home-470537350.html",
    { expectedAdId: "470537350" }
  );
  assert.deepEqual(consultantPhone.phones, [], "adjacent consultant contact is not attributed to the ad");


  // Some detail versions publish the target in __NEXT_DATA__ rather than Flight.
  currentHtml = `<!doctype html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: { pageProps: { ad: {
      id: "470537350",
      title: "منزل آزمایشی دانشجو",
      telephone: "09123334455",
      price: [{ amount: 150000000000 }],
      location: "مشهد، دانشجو",
    } } },
  })}</script>`;
  const nextData = parseSheypoorDetailHtml(currentHtml, {
    adUrl: "https://www.sheypoor.com/mashhad/home-470537350.html",
    expectedAdId: "470537350",
    expectedTitle: "منزل 255 متری دانشجو 12",
  });
  assert.equal(nextData.status, "ok");
  assert.equal(nextData.row.code, "470537350");
  assert.deepEqual(nextData.phones, ["09123334455"]);

  // A modern detail Flight object may contain only an exact ID and phone.
  // The URL/title are reused from the matching search candidate only.
  setFlightPayload([{
    id: "470537350",
    phone: "09125554433",
    description: "مشخصات عمومی آگهی",
  }]);
  const sparseFlight = await fetchSheypoorDetail(
    "https://www.sheypoor.com/mashhad/home-470537350.html",
    {
      expectedAdId: "470537350",
      expectedTitle: "منزل 255 متری دانشجو 12",
      fallbackListing: { postedAt: "امروز", priceText: "اجاره توافقی", location: "مشهد، دانشجو", attributes: [{ k: "متراژ", v: "255" }] },
    }
  );
  assert.equal(sparseFlight.status, "ok");
  assert.equal(sparseFlight.row.code, "470537350");
  assert.equal(sparseFlight.row.title, "منزل 255 متری دانشجو 12");
  assert.equal(sparseFlight.row.postedAt, "امروز");
  assert.equal(sparseFlight.row.priceText, "اجاره توافقی");
  assert.equal(sparseFlight.row.location, "مشهد، دانشجو");
  assert.deepEqual(sparseFlight.row.attributes, [{ k: "متراژ", v: "255" }]);
  assert.deepEqual(sparseFlight.phones, ["09125554433"]);

  // The target id may be represented by its canonical URL rather than an id field.
  currentHtml = `<!doctype html><script type="application/ld+json">${JSON.stringify({
    "@type": "Product",
    name: "منزل آزمایشی دانشجو",
    url: "https://www.sheypoor.com/mashhad/home-470537350.html",
    telephone: "09124445566",
    offers: { price: "150000000000" },
  })}</script>`;
  const byCanonicalUrl = parseSheypoorDetailHtml(currentHtml, {
    adUrl: "https://www.sheypoor.com/mashhad/home-470537350.html",
    expectedAdId: "470537350",
  });
  assert.equal(byCanonicalUrl.status, "ok");
  assert.equal(byCanonicalUrl.row.code, "470537350");
  assert.deepEqual(byCanonicalUrl.phones, ["09124445566"]);

  // If Node fetch returns a shell, a public HTTP/1.1 fallback can supply the
  // same ad's structured HTML. It never follows an unrelated ad.
  const primaryHtml = currentHtml;
  globalThis.fetch = async () => new Response("<html><body>app shell</body></html>", {
    status: 200,
    headers: { "Content-Type": "text/html" },
  });
  let curlCalled = false;
  const retried = await fetchSheypoorDetail(
    "https://www.sheypoor.com/mashhad/home-470537350.html",
    {
      expectedAdId: "470537350",
      curlFetcher: async () => {
        curlCalled = true;
        return { status: 200, text: () => primaryHtml };
      },
    }
  );
  assert.equal(curlCalled, true);
  assert.equal(retried.status, "ok");
  assert.deepEqual(retried.phones, ["09124445566"]);

  console.log("✅ Sheypoor detail tests passed (exact ad match, public phones, session-cookie passthrough, modern phone field, masked values, fail-closed ambiguity).");
} finally {
  globalThis.fetch = originalFetch;
}
