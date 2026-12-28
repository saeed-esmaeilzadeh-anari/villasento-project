// End-to-end offline test: Sheypoor task link → panel dispatch → Contact Tab
// Runner (extension v1.3.0) → in-page extraction → contact-results → merged
// run-detail LIST. The final printed list carries several sample phone
// numbers — the exact «مشاهده آگهیها» behavior the operator asked for.
//
// Run: node scripts/lead-crawler/test-sheypoor-e2e-list.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const swSource = readFileSync(path.join(repoRoot, "extension", "divar-session-bridge", "service-worker.js"), "utf8");

// ── the panel-side link normalization (mirror of LeadCrawler.tsx v1.3.0) ───
function normalizeSheypoorAdUrl(link, adId) {
  const raw = String(link ?? "").trim();
  try {
    if (raw) {
      const u = new URL(raw, "https://www.sheypoor.com/");
      if (u.protocol !== "https:") return null;
      let host = u.hostname.toLowerCase();
      if (host === "sheypoor.com") host = "www.sheypoor.com";
      if (!(host === "www.sheypoor.com" || host.endsWith(".sheypoor.com"))) return null;
      u.hostname = host;
      u.protocol = "https:";
      return u.toString();
    }
  } catch { /* fall through */ }
  const id = String(adId ?? "").trim();
  if (/^\d{6,15}$/.test(id)) return `https://www.sheypoor.com/v/${id}`;
  return null;
}

// ── fake document pieces ───
function makeElement({ text = "", attrs = {}, onClick = null }) {
  return {
    textContent: text,
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    getBoundingClientRect: () => ({ width: 160, height: 32 }),
    click() { if (onClick) onClick(); },
  };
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

const CFG = { settleMs: 30, afterClickMs: 30 };

// ── fixture pages (real Sheypoor structures, synthetic numbers) ───
// A. agency ad — full consultant number in the RSC payload (anonymous-visible)
const docA = () => makeDoc({
  bodyText: () => "ویلا ۱۴۱ متر · تماس: 0919XXX4466(نمایش کامل)",
  scripts: [makeElement({ text: 'self.__next_f.push([1,"8b:{\\"consultant\\":{\\"id\\":\\"1\\",\\"slug\\":\\"09194446677\\"}}"])' })],
  html: "<html><body>ویلا</body></html>",
});
// B. seller wrote the number inside the description text (visible plain)
const docB = () => makeDoc({
  bodyText: () => "فروش زمین ۱۴۰۰ متر … املاک نمونه\n۰۹۳۵۱۱۱۲۲۳۳\n۰۹۱۱۵۵۵۴۴۳۳",
  html: "<html><body>زمین</body></html>",
});
// C. owner ad — masked span revealer, logged-in: click shows the number
let revealedC = false;
const docC = () => makeDoc({
  bodyText: () => (revealedC ? "شماره تماس: 09127778899" : "0937XXX6013(نمایش کامل)"),
  controls: [makeElement({ text: "0937XXX6013(نمایش کامل)", onClick: () => { revealedC = true; } })],
  html: "<html><body>آپارتمان</body></html>",
});
// D. contact button click → tel: link appears
let clickedD = false;
const docD = () => {
  const control = makeElement({ text: "اطلاعات تماس", onClick: () => { clickedD = true; } });
  const doc = makeDoc({
    bodyText: () => (clickedD ? "" : "اطلاعات تماس"),
    controls: [control],
    html: "<html><body>ویلایی</body></html>",
  });
  doc.querySelectorAll = (selector) => {
    if (selector === 'a[href^="tel:"]') return clickedD ? [makeElement({ attrs: { href: "tel:+989121234567" } })] : [];
    if (selector === REVEAL_SELECTOR) return [control];
    if (selector === "script") return [];
    return [];
  };
  return doc;
};
// E. anonymous visitor — span click navigates to /session → login_required
const locE = { pathname: "/v/x" };
const docE = () => makeDoc({
  bodyText: () => "0902XXX1548(نمایش کامل)",
  controls: [makeElement({ text: "0902XXX1548(نمایش کامل)", onClick: () => { locE.pathname = "/session"; } })],
  location: locE,
  html: "<html><body>سگ</body></html>",
});
// F. garbage link, numeric id only — the id fallback rebuilds a working URL
const docF = () => makeDoc({
  bodyText: () => "اجاره سوئیت · ۰۹۱۹۳۳۳۴۴۵۵",
  html: "<html><body>سوئیت</body></html>",
});

// ── fake service-worker environment ───
// Pages are keyed by the trailing numeric ad id of the URL.
const tabPages = {
  "461259123": docA,
  "454326518": docB,
  "470634840": docC,
  "470635040": docD,
  "470634999": docE,
  "470634888": docF,
};

// Trailing numeric ad id of a Sheypoor URL (slug or bare form, with or
// without the .html suffix) — plain string ops, no regex escaping traps.
function adIdFrom(url) {
  const tail = String(url).split("/").pop() || "";
  const digits = tail.replace(".html", "").split("-").pop() || "";
  return digits.length >= 6 && digits.length <= 15 && Number.isFinite(Number(digits)) ? digits : "";
}

const openedTabs = new Map();
const listeners = [];
const chrome = {
  runtime: { onMessage: { addListener: (fn) => listeners.push(fn) } },
  storage: { session: { get: async () => ({ enabled: true }), set: async () => {} } },
  cookies: { getAll: async () => [] },
  tabs: {
    create: async ({ url }) => {
      const id = 1000 + openedTabs.size;
      openedTabs.set(id, { id, url, status: "complete" });
      return { id };
    },
    get: async (id) => openedTabs.get(id),
    remove: async (id) => { openedTabs.delete(id); },
  },
  scripting: {
    executeScript: async ({ target }) => {
      const tab = openedTabs.get(target.tabId);
      const page = tabPages[adIdFrom(tab.url)];
      if (!page) return [{ result: { reason: "not_available", phones: [], via: "none" } }];
      const doc = page();
      const previousDocument = globalThis.document;
      const previousLocation = globalThis.location;
      globalThis.document = doc;
      if (doc.location) globalThis.location = doc.location;
      try {
        const factory = new Function("chrome", swSource + "\n;return extractContactInPage;");
        const extract = factory(chrome);
        const value = await extract(CFG);
        return [{ result: value }];
      } finally {
        globalThis.document = previousDocument;
        if (previousLocation === undefined) delete globalThis.location;
        else globalThis.location = previousLocation;
      }
    },
  },
};

new Function("chrome", swSource)(chrome); // registers the message listener
assert.equal(listeners.length, 1, "service worker registered");
const listener = listeners[0];
const dispatchSW = (message) =>
  new Promise((resolve) => {
    const keepAlive = listener(message, { url: "https://www.vilasento.ir/admin" }, (response) => resolve(response));
    if (keepAlive !== true) resolve(null);
  });

const CHANNEL = "VILASENTO_DIVAR_BRIDGE";

// ── fake server: task queue + results store + run-detail merge ───
const runRows = [
  { source: "sheypoor", code: "461259123", title: "فروش ویلا ۱۴۱ متر سند‌دار", link: "/v/فروش-ویلا-141-متر-سند-دار-461259123.html", phones: [], phoneStatus: "pending" },
  { source: "sheypoor", code: "454326518", title: "فروش زمین اداری تجاری ۱۴۰۰ متر", link: "https://sheypoor.com/v/454326518.html", phones: [], phoneStatus: "pending" },
  { source: "sheypoor", code: "470634840", title: "واگذاری آگهی با شماره ماسک", link: "https://www.sheypoor.com/v/470634840", phones: [], phoneStatus: "pending" },
  { source: "sheypoor", code: "470635040", title: "اجاره ویلایی سوئیت", link: "https://www.sheypoor.com/v/470635040", phones: [], phoneStatus: "pending" },
  { source: "sheypoor", code: "470634999", title: "آگهی ناشناس (بدون ورود)", link: "https://www.sheypoor.com/v/470634999", phones: [], phoneStatus: "pending" },
  { source: "sheypoor", code: "470634888", title: "اجاره سوئیت (لینک خراب، فقط شناسه)", link: "   ", phones: [], phoneStatus: "pending" },
];
let taskQueue = runRows.map((row, index) => ({
  id: `t${index + 1}`,
  kind: "sheypoor",
  token: row.code,
  contactUuid: "",
  link: row.link,
}));
const postedResults = [];

// ── the panel loop (faithful mirror of LeadCrawler.tsx dispatchSheypoorTask + tick) ──
async function runPanelAssistLoop() {
  for (const task of taskQueue) {
    const url = normalizeSheypoorAdUrl(task.link, task.token); // panel-side normalize
    let response;
    if (!url) {
      response = { ok: true, result: { reason: "invalid_url", phones: [] } };
    } else {
      response = await dispatchSW({ channel: CHANNEL, type: "TAB_SHEYPOOR_CONTACT", url });
    }
    const reason = response?.result?.reason || "error";
    const phones = response?.result?.phones || [];
    // POST contact-results → the server merges into the run detail
    postedResults.push({ runId: "run-1", results: [{ id: task.id, token: task.token, phones, reason }] });
    const row = runRows.find((r) => r.code === task.token);
    if (row) {
      if (phones.length > 0) { row.phones = [...phones]; row.phoneStatus = "ok"; }
      else row.phoneStatus = reason;
    }
  }
  taskQueue = [];
}
await runPanelAssistLoop();

// ── assertions: the merged LIST carries sample numbers ───
const list = runRows.map((r) => ({ code: r.code, title: r.title, phones: r.phones, phoneStatus: r.phoneStatus }));
const withPhones = list.filter((r) => r.phones.length > 0);
if (withPhones.length < 5) console.log(JSON.stringify(list, null, 1));
assert.ok(withPhones.length >= 5, `at least 5 rows carry numbers (got ${withPhones.length})`);

const byCode = Object.fromEntries(list.map((r) => [r.code, r]));
assert.deepEqual(byCode["461259123"].phones, ["09194446677"], "relative link resolved; agency consultant slug from RSC payload");
assert.deepEqual(byCode["454326518"].phones.sort(), ["09115554433", "09351112233"], "apex link rewritten to www; seller-written numbers in description");
assert.deepEqual(byCode["470634840"].phones, ["09127778899"], "owner ad: number appears after clicking the masked span");
assert.deepEqual(byCode["470635040"].phones, ["09121234567"], "tel: link after the contact button click");
assert.deepEqual(byCode["470634999"].phones, [], "anonymous /session stays empty");
assert.equal(byCode["470634999"].phoneStatus, "login_required");
assert.deepEqual(byCode["470634888"].phones, ["09193334455"], "whitespace-only link: the numeric-id fallback rebuilt a working URL");
assert.ok(postedResults.length === runRows.length, "every task result was posted");

// ── print the final list exactly like «مشاهده آگهیها» ───
console.log("\n── لیست نهایی آگهی‌ها (شبیه‌سازی مشاهده آگهی‌ها) ──");
for (const r of list) {
  const phonesText = r.phones.length > 0 ? r.phones.join(" ، ") : `(${r.phoneStatus})`;
  console.log(`• ${r.title}\n    کد ${r.code} · تماس: ${phonesText}`);
}
console.log(`\n✅ E2E list test passed — ${withPhones.length}/${list.length} rows carry sample numbers.`);
