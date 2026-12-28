// Offline test for the Contact Tab Runner (extension v1.2.0).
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

// ── chrome / listener scaffolding ───────────────────────────────────────────────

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
  const factory = new Function("chrome", swSource + "\n;return extractContactInPage;");
  const extractContactInPage = factory(chrome);
  assert.equal(typeof extractContactInPage, "function", "worker exposes extractContactInPage");
  return extractContactInPage;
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

// ── fake document for the injected extractor ───────────────────────────────────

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
  globalThis.document = doc;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.document = previous;
    });
}

function makeDoc({ tels = [], controls = [], bodyText = () => "", scripts = [] }) {
  return {
    body: { get innerText() { return bodyText(); } },
    querySelectorAll(selector) {
      if (selector === 'a[href^="tel:"]') return tels;
      if (selector === 'button, [role="button"], a[href]') return controls;
      if (selector === "script") return scripts;
      return [];
    },
  };
}

const CFG = { settleMs: 40, afterClickMs: 40 };

// ── extraction scenarios ─────────────────────────────────────────────────────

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

  // 7. embedded SSR JSON (script payload) is scanned too.
  const dataDoc = makeDoc({
    bodyText: () => "بدون شماره ظاهری",
    scripts: [makeElement({ text: 'window.__DATA__={"contact":{"phone":"09121112233"}}' })],
  });
  await withDocument(dataDoc, async () => {
    const out = await extract(CFG);
    assert.equal(out.reason, "ok");
    assert.deepEqual(out.phones, ["09121112233"]);
  });
}

// ── SW orchestration scenarios ────────────────────────────────────────────────

async function orchestrationScenarios() {
  // 8. happy path: tab is opened hidden, extraction result is passed through, tab closed.
  const created = [];
  const removed = [];
  let executeCalls = 0;
  const { chrome, listeners } = makeChrome({
    tabs: {
      create: async (opts) => { created.push(opts); return { id: 7 }; },
      get: async () => ({ status: "complete" }),
      remove: async (id) => { removed.push(id); },
    },
    executeScript: async (opts) => {
      executeCalls += 1;
      assert.equal(opts.func.name, "extractContactInPage");
      assert.deepEqual(opts.target, { tabId: 7 });
      return [{ result: { reason: "ok", phones: ["09915717652"], via: "text" } }];
    },
  });
  const extract = loadWorker(chrome);
  const dispatch = makeDispatcher(chrome, listeners);
  const response = await dispatch({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url: "https://sheypoor.com/v/470567493" });
  assert.equal(response?.ok, true, "TAB request succeeds");
  assert.equal(response?.result?.reason, "ok");
  assert.deepEqual(response?.result?.phones, ["09915717652"]);
  assert.deepEqual(created, [{ url: "https://sheypoor.com/v/470567493", active: false }]);
  assert.deepEqual(removed, [7]);
  assert.equal(executeCalls, 1);
  await extractionScenarios(extract);

  // 9. allowlist: non-Sheypoor URL never opens a tab.
  const created2 = [];
  const { chrome: chrome2, listeners: listeners2 } = makeChrome({
    tabs: {
      create: async (opts) => { created2.push(opts); return { id: 1 }; },
      get: async () => ({ status: "complete" }),
      remove: async () => {},
    },
    executeScript: async () => [{ result: null }],
  });
  const dispatch2 = makeDispatcher(chrome2, loadWorker(chrome2) && listeners2);
  const invalid = await dispatch2({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url: "https://evil.example.com/ad" });
  assert.equal(invalid?.result?.reason, "invalid_url");
  assert.deepEqual(created2, [], "no tab is opened for non-Sheypoor URLs");

  // 10. single-tab mutex: a second concurrent request reports busy.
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
  const dispatch3 = makeDispatcher(chrome3, loadWorker(chrome3) && listeners3);
  const first = dispatch3({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url: "https://sheypoor.com/v/470613445" });
  await new Promise((r) => setTimeout(r, 20));
  const second = await dispatch3({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url: "https://sheypoor.com/v/470612334" });
  assert.equal(second?.result?.reason, "busy", "second concurrent tab request is rejected as busy");
  releaseExecute();
  const firstResult = await first;
  assert.equal(firstResult?.result?.reason, "ok");

  // 11. legacy SW fetch path still answers (fallback for older panels).
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 200, text: async () => "<html>تماس 09121112233</html>" });
  try {
    const { chrome: chrome4, listeners: listeners4 } = makeChrome({ tabs: {}, executeScript: async () => [] });
    const dispatch4 = makeDispatcher(chrome4, loadWorker(chrome4) && listeners4);
    const legacy = await dispatch4({ channel: CHANNEL, type: "SHEYPOOR_CONTACT_FETCH", url: "https://tehran.sheypoor.com/v/470603134" });
    assert.equal(legacy?.ok, true);
    assert.equal(legacy?.result?.reason, "ok");
    assert.deepEqual(legacy?.result?.phones, ["09121112233"]);
  } finally {
    globalThis.fetch = originalFetch;
  }

  // 12. unknown message types stay rejected (used by the panel's fallback).
  const { chrome: chrome5, listeners: listeners5 } = makeChrome({ tabs: {}, executeScript: async () => [] });
  const dispatch5 = makeDispatcher(chrome5, loadWorker(chrome5) && listeners5);
  const unknown = await dispatch5({ channel: CHANNEL, type: "NOT_A_TYPE" });
  assert.equal(unknown?.ok, false, "unknown message types are rejected");
}

await orchestrationScenarios();
console.log("✅ Contact Tab Runner tests passed (extraction, allowlist, mutex, legacy fallback).");
