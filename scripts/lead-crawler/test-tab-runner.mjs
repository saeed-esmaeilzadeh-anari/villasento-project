// Offline test for the Contact Tab Runner (extension v1.3.0).
// Stubs chrome.tabs / chrome.scripting / document — no browser, no network.
// Run: node scripts/lead-crawler/test-tab-runner.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const swSource = readFileSync(
  path.join(repoRoot, "extension", "divar-session-bridge", "service-worker.js"),
  "utf8",
);

// ── chrome / listener scaffolding ───────────────────────────────────────────────────────────────

function makeChrome({ enabled = true, tabs, executeScript }) {
  const listeners = [];
  const chrome = {
    runtime: { onMessage: { addListener: (fn) => listeners.push(fn) } },
    storage: {
      session: {
        get: async () => ({ enabled }),
        set: async () => {},
      },
    },
    cookies: { getAll: async () => [] },
    tabs,
    scripting: { executeScript },
  };
  return { chrome, listeners };
}

function loadWorker(chrome) {
  const factory = new Function("chrome", swSource + "\n;return { extract: extractContactInPage, normalize: normalizeSheypoorAdUrl };");
  const { extract, normalize } = factory(chrome);
  assert.equal(typeof extract, "function", "worker exposes extractContactInPage");
  assert.equal(typeof normalize, "function", "worker exposes normalizeSheypoorAdUrl");
  return { extract, normalize };
}

function makeDispatcher(chrome, listeners) {
  assert.equal(listeners.length, 1, "service worker registers its message listener");
  const listener = listeners[0];
  return (message) =>
    new Promise((resolve) => {
      const sender = { url: "https://www.vilasento.ir/admin/lead-crawler" };
      const keepAlive = listener(message, sender, (response) => resolve(response));
      if (keepAlive !== true) resolve(null);
    });
}

const CHANNEL = "VILASENTO_DIVAR_BRIDGE";

// ── fake document for the injected extractor ──────────────────────────────────────────────────────────

function makeElement({ text = "", attrs = {}, onClick = null }) {
  return {
    textContent: text,
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    getBoundingClientRect: () => ({ width: 120, height: 30 }),
    click() { if (onClick) onClick(); },
  };
}

function withDocument(doc, fn) {
  const previous = globalThis.document;
  const previousLocation = globalThis.location;
  globalThis.document = doc;
  if (doc.location) globalThis.location = doc.location;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.document = previous;
      if (previousLocation === undefined) delete globalThis.location;
      else globalThis.location = previousLocation;
    });
}

const REVEAL_SELECTOR = 'button, [role="button"], a[href], span';

function makeDoc({ tels = [], controls = [], bodyText = () => "", scripts = [], html = "", location = null }) {
  return {
    location,
    body: { get innerText() { return bodyText(); } },
    documentElement: { get outerHTML() { return typeof html === "function" ? html() : html; } },
    querySelectorAll(selector) {
      if (selector === 'a[href^="tel:"]') return tels;
      if (selector === REVEAL_SELECTOR) return controls;
      if (selector === "script") return scripts;
      return [];
    },
  };
}

const CFG = { settleMs: 40, afterClickMs: 40 };

// ── URL normalization (v1.3.0 root-cause fix) ─────────────────────────────────────────────────────

function normalizationScenarios(normalize) {
  // Relative /v/… paths (Sheypoor's own listing markup) resolve to www.
  assert.equal(normalize("/v/فروش-ویلا-461259123.html"), "https://www.sheypoor.com/v/%D9%81%D8%B1%D9%88%D8%B4-%D9%88%DB%8C%D9%84%D8%A7-461259123.html");
  // Apex host is rewritten to the verified www host.
  assert.equal(normalize("https://sheypoor.com/v/470567493"), "https://www.sheypoor.com/v/470567493");
  // City subdomains pass through untouched.
  assert.equal(normalize("https://tehran.sheypoor.com/v/470603134"), "https://tehran.sheypoor.com/v/470603134");
  // Insecure schemes are rejected.
  assert.equal(normalize("http://www.sheypoor.com/v/1"), null);
  // Non-Sheypoor hosts are rejected (allowlist stays strict).
  assert.equal(normalize("https://evil.example.com/ad"), null);
  assert.equal(normalize(""), null);
  assert.equal(normalize(null), null);
}

// ── extraction scenarios ────────────────────────────────────────────────────────────────

async function extractionScenarios(extract) {
  // 1. tel: link wins immediately (prefix variants normalize to 09…).
  const telDoc = makeDoc({
    tels: [makeElement({ attrs: { href: "tel:+989121234567" } }), makeElement({ attrs: { href: "tel:09915717652" } })],
    bodyText: () => "بدون شماره",
  });
  await withDocument(telDoc, async () => {
    const out = await extract(CFG);
    assert.equal(out.reason, "ok");
    assert.equal(out.via, "tel");
    assert.deepEqual(out.phones.sort(), ["09121234567", "09915717652"]);
  });

  // 2. Persian digits in the rendered text are normalized.
  const faDoc = makeDoc({ bodyText: () => "شماره تماس: ۰۹۱۲۳۴۵۶۷۸۹" });
  await withDocument(faDoc, async () => {
    const out = await extract(CFG);
    assert.equal(out.reason, "ok");
    assert.deepEqual(out.phones, ["09123456789"]);
  });

  // 3. masked placeholders can never match.
  const maskedDoc = makeDoc({ bodyText: () => "تماس: 0915XXX2104", controls: [] });
  await withDocument(maskedDoc, async () => {
    const out = await extract(CFG);
    assert.equal(out.reason, "not_available");
    assert.deepEqual(out.phones, []);
  });

  // 4. digit-boundary guard: numbers inside longer digit runs are rejected.
  const boundaryDoc = makeDoc({ bodyText: () => "کد 123091212345678 در متن" });
  await withDocument(boundaryDoc, async () => {
    const out = await extract(CFG);
    assert.equal(out.reason, "not_available");
  });

  // 5. anonymous visitor: the reveal control links to /session → login_required, no click.
  let clicks = 0;
  const loginDoc = makeDoc({
    bodyText: () => "تماس: 0915XXX2104",
    controls: [makeElement({ text: "نمایش اطلاعات تماس", attrs: { href: "https://sheypoor.com/session?redirect=/ad" }, onClick: () => { clicks += 1; } })],
  });
  await withDocument(loginDoc, async () => {
    const out = await extract(CFG);
    assert.equal(out.reason, "login_required");
    assert.equal(clicks, 0, "session-linked reveal control is never clicked");
  });

  // 6. logged-in visitor: number appears after clicking the reveal control.
  let revealed = false;
  const clickDoc = makeDoc({
    bodyText: () => (revealed ? "شماره: ۰۹۹۱۵۷۱۷۶۵۲" : "برای مشاهده شماره کلیک کنید"),
    controls: [makeElement({ text: "نمایش اطلاعات تماس", onClick: () => { revealed = true; } })],
  });
  await withDocument(clickDoc, async () => {
    const out = await extract(CFG);
    assert.equal(out.reason, "ok");
    assert.equal(out.via, "text+click");
    assert.deepEqual(out.phones, ["09915717652"]);
  });

  // 7. embedded SSR JSON (script payload) is scanned too — the real agency
  //    page keeps the FULL consultant number in its RSC payload.
  const dataDoc = makeDoc({
    bodyText: () => "بدون شماره ظاهری",
    scripts: [makeElement({ text: 'self.__next_f.push([1,"4a:{\\"consultant\\":{\\"slug\\":\\"09121112233\\"}}"])' })],
  });
  await withDocument(dataDoc, async () => {
    const out = await extract(CFG);
    assert.equal(out.reason, "ok");
    assert.deepEqual(out.phones, ["09121112233"]);
  });

  // 8. v1.3.0 — Sheypoor's real inline revealer is a SPAN carrying the masked
  //    number («0937XXX6013(نمایش کامل)»), not a button. It must be found,
  //    preferred over the «اطلاعات تماس» button, clicked, and the number read.
  let spanClicks = 0;
  let buttonClicks = 0;
  const spanDoc = makeDoc({
    bodyText: () => (spanClicks > 0 ? "شماره تماس: ۰۹۳۷۵۰۶۶۰۱۳" : "مست-hidden 0937XXX6013(نمایش کامل)"),
    controls: [
      makeElement({ text: "اطلاعات تماس", onClick: () => { buttonClicks += 1; } }),
      makeElement({ text: "0937XXX6013(نمایش کامل)", onClick: () => { spanClicks += 1; } }),
    ],
  });
  await withDocument(spanDoc, async () => {
    const out = await extract(CFG);
    assert.equal(out.reason, "ok");
    assert.equal(out.via, "text+click");
    assert.deepEqual(out.phones, ["09375066013"]);
    assert.equal(spanClicks, 1, "the masked-number span is clicked");
    assert.equal(buttonClicks, 0, "the button is not needed once the span works");
  });

  // 9. v1.3.0 — span click reveals nothing but the visitor got navigated to
  //    /session (anonymous) → login_required, not a vague not_available.
  const navLocation = { pathname: "/v/x" };
  const navSpan = makeElement({ text: "0937XXX6013(نمایش کامل)", onClick: () => { navLocation.pathname = "/session"; } });
  const navDoc = makeDoc({
    bodyText: () => "مست-hidden 0937XXX6013(نمایش کامل)",
    controls: [navSpan],
    location: navLocation,
  });
  await withDocument(navDoc, async () => {
    const out = await extract(CFG);
    assert.equal(out.reason, "login_required", "post-click /session navigation is reported as login_required");
  });

  // 10. v1.3.0 — document HTML is the last-resort scan surface.
  const htmlDoc = makeDoc({
    bodyText: () => "بدون شماره",
    scripts: [],
    html: '<div data-owner="09121112233"></div>',
  });
  await withDocument(htmlDoc, async () => {
    const out = await extract(CFG);
    assert.equal(out.reason, "ok");
    assert.equal(out.via, "html");
    assert.deepEqual(out.phones, ["09121112233"]);
  });
}

// ── SW orchestration scenarios ────────────────────────────────────────────────────────────────

async function orchestrationScenarios() {
  // 11. happy path: tab is opened hidden, extraction result is passed through, tab closed.
  const created = [];
  const removed = [];
  let executeCalls = 0;
  const { chrome, listeners } = makeChrome({
    tabs: {
      create: async (opts) => { created.push(opts); return { id: 7 }; },
      get: async () => ({ status: "complete", url: "https://www.sheypoor.com/v/470567493" }),
      remove: async (id) => { removed.push(id); },
    },
    executeScript: async (opts) => {
      executeCalls += 1;
      assert.equal(opts.func.name, "extractContactInPage");
      assert.deepEqual(opts.target, { tabId: 7 });
      return [{ result: { reason: "ok", phones: ["09915717652"], via: "text" } }];
    },
  });
  const { extract, normalize } = loadWorker(chrome);
  normalizationScenarios(normalize);
  const dispatch = makeDispatcher(chrome, listeners);
  const response = await dispatch({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url: "https://sheypoor.com/v/470567493" });
  assert.equal(response?.ok, true, "TAB request succeeds");
  assert.equal(response?.result?.reason, "ok");
  assert.deepEqual(response?.result?.phones, ["09915717652"]);
  // v1.3.0: the apex URL the server sent is normalized to www before opening.
  assert.deepEqual(created, [{ url: "https://www.sheypoor.com/v/470567493", active: false }]);
  assert.deepEqual(removed, [7]);
  assert.equal(executeCalls, 1);
  await extractionScenarios(extract);

  // 12. v1.3.0 — relative task link is resolved to an absolute www URL.
  const createdRel = [];
  const { chrome: chromeRel, listeners: listenersRel } = makeChrome({
    tabs: {
      create: async (opts) => { createdRel.push(opts); return { id: 9 }; },
      get: async () => ({ status: "complete", url: "https://www.sheypoor.com/v/555444333.html" }),
      remove: async () => {},
    },
    executeScript: async () => [{ result: { reason: "ok", phones: ["09151112233"] } }],
  });
  const dispatchRel = makeDispatcher(chromeRel, loadWorker(chromeRel).extract && listenersRel);
  const rel = await dispatchRel({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url: "/v/555444333.html" });
  assert.equal(rel?.result?.reason, "ok");
  assert.deepEqual(createdRel, [{ url: "https://www.sheypoor.com/v/555444333.html", active: false }]);

  // 13. v1.3.0 — a tab that ended up on /session reports login_required
  //     WITHOUT injecting anything.
  let injected = 0;
  const { chrome: chromeSess, listeners: listenersSess } = makeChrome({
    tabs: {
      create: async () => ({ id: 12 }),
      get: async () => ({ status: "complete", url: "https://www.sheypoor.com/session?redirect=/v/x" }),
      remove: async () => {},
    },
    executeScript: async () => { injected += 1; return [{ result: null }]; },
  });
  const dispatchSess = makeDispatcher(chromeSess, loadWorker(chromeSess).extract && listenersSess);
  const sess = await dispatchSess({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url: "https://www.sheypoor.com/v/555444333.html" });
  assert.equal(sess?.result?.reason, "login_required", "/session redirect is detected before extraction");
  assert.equal(injected, 0, "the login page is never injected");

  // 14. v1.3.0 — a late load event no longer fails the task: extraction is
  //     attempted anyway (page is usually usable).
  const { chrome: chromeSlow, listeners: listenersSlow } = makeChrome({
    tabs: {
      create: async () => ({ id: 21 }),
      get: async () => ({ status: "loading", url: "https://www.sheypoor.com/v/555444333.html" }),
      remove: async () => {},
    },
    executeScript: async () => [{ result: { reason: "ok", phones: ["09361112233"] } }],
  });
  const dispatchSlow = makeDispatcher(chromeSlow, loadWorker(chromeSlow).extract && listenersSlow);
  const slow = await dispatchSlow({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url: "https://www.sheypoor.com/v/555444333.html" });
  assert.equal(slow?.result?.reason, "ok", "late load no longer aborts the task");
  assert.deepEqual(slow?.result?.phones, ["09361112233"]);

  // 15. allowlist: non-Sheypoor URL never opens a tab.
  const created2 = [];
  const { chrome: chrome2, listeners: listeners2 } = makeChrome({
    tabs: {
      create: async (opts) => { created2.push(opts); return { id: 1 }; },
      get: async () => ({ status: "complete" }),
      remove: async () => {},
    },
    executeScript: async () => [{ result: null }],
  });
  const dispatch2 = makeDispatcher(chrome2, loadWorker(chrome2).extract && listeners2);
  const invalid = await dispatch2({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url: "https://evil.example.com/ad" });
  assert.equal(invalid?.result?.reason, "invalid_url");
  assert.deepEqual(created2, [], "no tab is opened for non-Sheypoor URLs");

  // 16. single-tab mutex: a second concurrent request reports busy.
  let releaseExecute;
  const gate = new Promise((resolve) => { releaseExecute = resolve; });
  const { chrome: chrome3, listeners: listeners3 } = makeChrome({
    tabs: {
      create: async () => ({ id: 42 }),
      get: async () => ({ status: "complete" }),
      remove: async () => {},
    },
    executeScript: () => gate.then(() => [{ result: { reason: "ok", phones: ["09121112233"] } }]),
  });
  const dispatch3 = makeDispatcher(chrome3, loadWorker(chrome3).extract && listeners3);
  const first = dispatch3({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url: "https://sheypoor.com/v/470613445" });
  await new Promise((r) => setTimeout(r, 20));
  const second = await dispatch3({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url: "https://sheypoor.com/v/470612334" });
  assert.equal(second?.result?.reason, "busy", "second concurrent tab request is rejected as busy");
  releaseExecute();
  const firstResult = await first;
  assert.equal(firstResult?.result?.reason, "ok");

  // 17. legacy SW fetch path still answers (fallback for older panels).
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(String(url), "https://tehran.sheypoor.com/v/470603134", "fetch uses the normalized URL");
    return { status: 200, text: async () => "<html>تماس 09121112233</html>" };
  };
  try {
    const { chrome: chrome4, listeners: listeners4 } = makeChrome({ tabs: {}, executeScript: async () => [] });
    const dispatch4 = makeDispatcher(chrome4, loadWorker(chrome4).extract && listeners4);
    const legacy = await dispatch4({ channel: CHANNEL, type: "SHEYPOOR_CONTACT_FETCH", url: "https://tehran.sheypoor.com/v/470603134" });
    assert.equal(legacy?.ok, true);
    assert.equal(legacy?.result?.reason, "ok");
    assert.deepEqual(legacy?.result?.phones, ["09121112233"]);
  } finally {
    globalThis.fetch = originalFetch;
  }

  // 18. unknown message types stay rejected (used by the panel's fallback).
  const { chrome: chrome5, listeners: listeners5 } = makeChrome({ tabs: {}, executeScript: async () => [] });
  const dispatch5 = makeDispatcher(chrome5, loadWorker(chrome5).extract && listeners5);
  const unknown = await dispatch5({ channel: CHANNEL, type: "NOT_A_TYPE" });
  assert.equal(unknown?.ok, false, "unknown message types are rejected");
}

await orchestrationScenarios();
console.log("✅ Contact Tab Runner tests passed (18 scenarios: normalization, span revealer, /session, late-load, allowlist, mutex, legacy fallback).");
