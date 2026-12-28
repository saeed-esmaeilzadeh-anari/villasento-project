const CHANNEL = "VILASENTO_DIVAR_BRIDGE";
const PRODUCTION_ORIGINS = new Set([
  "https://vilasento.ir",
  "https://www.vilasento.ir"
]);
const LOCAL_DEV_ORIGINS = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000"
]);
const PRODUCTION_API = "https://www.vilasento.ir";
const ALLOWED_COOKIE_NAMES = new Set(["token", "did", "sAccessToken", "sFrontToken", "player_id"]);
// Sheypoor session relay (v1.1.0): only auth-looking cookie names ever leave
// the browser — analytics/tracking cookies are never collected.
const SHEYPOOR_SESSION_NAME_RE = /(?:session|token|auth|login|remember|sid|jwt|user)/i;
const DIVAR_API = "https://api.divar.ir";
const DIVAR_WEB = "https://divar.ir";

/** Decode a JWT payload expiry (unix seconds) WITHOUT exposing the token. */
function decodeJwtExp(jwt) {
  try {
    const part = String(jwt || "").split(".")[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json = JSON.parse(atob(padded));
    return Number.isFinite(json?.exp) ? Number(json.exp) : null;
  } catch {
    return null;
  }
}

/**
 * Resolve the API origin from the actual content-script sender, never from
 * message data controlled by the page. Local endpoints are enabled only for
 * the standard Next.js dev origins; production always uses the canonical host.
 */
function resolveApiOrigin(sender) {
  const senderUrl = sender?.url || sender?.tab?.url;
  if (!senderUrl) return null;

  try {
    const origin = new URL(senderUrl).origin;
    if (PRODUCTION_ORIGINS.has(origin)) return PRODUCTION_API;
    if (LOCAL_DEV_ORIGINS.has(origin)) return origin;
  } catch {
    // Invalid sender URLs are not trusted.
  }
  return null;
}

async function getDivarCookieHeader() {
  const cookies = await chrome.cookies.getAll({ domain: "divar.ir" });
  return cookies
    .filter((cookie) => ALLOWED_COOKIE_NAMES.has(cookie.name) && cookie.value && !/[\r\n;]/.test(cookie.value))
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

async function getSheypoorCookieHeader() {
  const cookies = await chrome.cookies.getAll({ domain: "sheypoor.com" });
  return cookies
    .filter((cookie) => SHEYPOOR_SESSION_NAME_RE.test(cookie.name) && cookie.value && !/[\r\n;]/.test(cookie.value))
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

/**
 * Session snapshot for PING/CONNECT. Returns ONLY presence/expiry flags —
 * never cookie values, JWTs or other secret material (the reply goes to page JS).
 * `token` (current Divar web session) is preferred over `sAccessToken`.
 */
async function getDivarSessionInfo() {
  const header = await getDivarCookieHeader();
  const authValue =
    /(?:^|; )token=([^;]*)/.exec(header)?.[1] ||
    /(?:^|; )sAccessToken=([^;]*)/.exec(header)?.[1] ||
    "";
  const exp = decodeJwtExp(authValue);
  const now = Math.floor(Date.now() / 1000);
  return {
    sessionDetected: Boolean(authValue),
    sessionExpiresInSeconds: exp != null ? exp - now : null,
    sessionExpired: exp != null && exp <= now,
    sheypoorSessionDetected: (await getSheypoorCookieHeader()).length > 0,
  };
}

// ── browser-side Divar contact retrieval (the production-404 fix) ──
// The server-side contact_info_v2 call is answered 404 by Divar's edge for
// datacenter egress IPs even with a perfectly valid session (verified live:
// anonymous → 401 JSON, malformed JWT → 403 plain text, no contract returns
// 404). Issuing the SAME request from the operator's own browser (own
// session, own IP, real TLS) behaves exactly like normal browsing. No
// captcha/auth bypass exists here: whatever Divar answers is classified.

function extractPhones(text) {
  const found = new Set();
  const s = String(text || "");
  const re = /(?:\+98|0098|98|0)?9\d{2}[-\s]?\d{3}[-\s]?\d{4}/g;
  for (const raw of s.match(re) || []) {
    let p = raw.replace(/[-\s]/g, "");
    if (p.startsWith("+98")) p = "0" + p.slice(3);
    else if (p.startsWith("0098")) p = "0" + p.slice(4);
    else if (p.startsWith("98") && p.length === 12) p = "0" + p.slice(2);
    else if (p.length === 10 && p.startsWith("9")) p = "0" + p;
    if (/^0\d{10}$/.test(p) || /^0\d{8,10}$/.test(p)) found.add(p);
  }
  return [...found];
}

/** Same taxonomy as scripts/lead-crawler/lib/divar.mjs — identical reason strings. */
function classifyContactResponse(status, data) {
  const type = String(data?.type || "");
  if (data?.hip_action || /CAPTCHA/i.test(type)) return { reason: "captcha_required", restricted: true };
  if (status === 401) return { reason: "session_expired" };
  if (status === 403) {
    if (type === "LOGIN_REQUIRED") return { reason: "login_required" };
    if (/RATE|LIMIT/i.test(type)) return { reason: "rate_limited" };
    if (type) return { reason: "contact_restricted", restricted: true };
    return { reason: "unknown_access_denied", restricted: true };
  }
  if (status === 404) {
    if (type === "CONTACT_NOT_FOUND" || type === "NOT_FOUND") return { reason: "contact_not_available" };
    return { reason: "endpoint_contract_mismatch" };
  }
  if (status === 410) return { reason: "ad_unavailable" };
  if (status === 429) return { reason: "rate_limited", restricted: true };
  if (status !== 200) return { reason: "error_" + status };
  return { reason: "ok" };
}

/**
 * ONE real contact_info_v2 request issued from THIS browser (the operator's
 * own logged-in session, own IP). On 404 the documented legacy contract
 * (contact_uuid body) is retried once. Nothing is logged or persisted here;
 * diagnostics carry metadata only.
 */
async function fetchDivarContactInBrowser(token, contactUuid) {
  const cookies = await chrome.cookies.getAll({ domain: "divar.ir" });
  const tokenCookie = cookies.find((cookie) => cookie.name === "token" && cookie.value);
  const endpoint = `${DIVAR_API}/v8/postcontact/web/contact_info_v2/${encodeURIComponent(token)}`;
  const referer = `${DIVAR_WEB}/v/${encodeURIComponent(token)}`;

  const baseHeaders = {
    "Accept": "application/json",
    "Content-Type": "application/json",
    "Origin": DIVAR_WEB,
    "Referer": referer,
  };
  if (tokenCookie) baseHeaders["Authorization"] = `Basic ${tokenCookie.value}`;

  let response = await fetch(endpoint, {
    method: "POST",
    credentials: "include",
    headers: baseHeaders,
    body: "{}",
  });
  let text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* non-json body */ }

  let classified = classifyContactResponse(response.status, data);
  if (response.status === 404 && contactUuid) {
    // Legacy contract retry (same endpoint, contact_uuid body, no Authorization).
    const legacyHeaders = {
      "Accept": "application/json",
      "Content-Type": "application/json",
      "Origin": DIVAR_WEB,
      "Referer": referer,
    };
    response = await fetch(endpoint, {
      method: "POST",
      credentials: "include",
      headers: legacyHeaders,
      body: JSON.stringify({ contact_uuid: String(contactUuid).slice(0, 120) }),
    });
    text = await response.text();
    data = null;
    try { data = JSON.parse(text); } catch { /* non-json body */ }
    classified = classifyContactResponse(response.status, data);
  }

  return {
    reason: classified.reason,
    phones: classified.reason === "ok" ? extractPhones(text) : [],
    httpStatus: response.status,
    responseType: typeof data?.type === "string" ? data.type : null,
    restricted: Boolean(classified.restricted),
  };
}

/**
 * Sheypoor ad-link normalization (v1.3.0): the same ad can reach the runner in
 * several shapes — an absolute https://www.sheypoor.com/v/…html URL, the apex
 * https://sheypoor.com/v/… form, a city-subdomain URL, or a RELATIVE /v/…
 * path (exactly how Sheypoor prints links in its own listing markup). The
 * apex form is rewritten to www (verified: some networks fail the apex
 * resolution/TLS while www always answers). Anything off sheypoor.com is
 * rejected, so the allowlist stays strict.
 */
function normalizeSheypoorAdUrl(rawUrl) {
  const raw = String(rawUrl || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw, "https://www.sheypoor.com/");
    if (u.protocol !== "https:") return null;
    let host = u.hostname.toLowerCase();
    if (host === "sheypoor.com") host = "www.sheypoor.com";
    if (!(host === "www.sheypoor.com" || host.endsWith(".sheypoor.com"))) return null;
    u.hostname = host;
    u.protocol = "https:";
    return u.toString();
  } catch {
    return null;
  }
}

async function fetchSheypoorContactInBrowser(adUrl) {
  const normalized = normalizeSheypoorAdUrl(adUrl);
  if (!normalized) {
    return { reason: "invalid_url", phones: [], httpStatus: null };
  }
  const response = await fetch(normalized, {
    method: "GET",
    credentials: "include",
    headers: { "Accept": "text/html,application/xhtml+xml" },
  });
  const html = await response.text();
  // Masked placeholders (0915XXX2104) can never match the digit-only pattern,
  // so only full numbers served by Sheypoor itself can come back here.
  const phones = response.status === 200 ? extractPhones(html) : [];
  return {
    reason:
      response.status === 200
        ? phones.length ? "ok" : "not_available"
        : "error_" + response.status,
    phones,
    httpStatus: response.status,
  };
}

// ── Contact Tab Runner (v1.2.0): real-page Sheypoor contact retrieval ──
// A service-worker fetch() cannot always see what a real visitor sees: part
// of the Sheypoor contact UI is rendered after hydration and the reveal
// control may send anonymous visitors to /session. Opening the ad in a REAL
// background tab of the operator's own logged-in browser, letting it render
// normally, clicking the reveal control when needed and reading the result
// from the DOM behaves exactly like a human visit — same session, same IP,
// same TLS, and no bypass of any protection.

/**
 * Injected into the ad tab by chrome.scripting.executeScript — MUST stay
 * fully self-contained (no references to service-worker scope). Waits for
 * the page to settle, reads tel: links / rendered text / embedded page data /
 * document HTML, and if nothing is found clicks the reveal controls (v1.3.0:
 * Sheypoor's real inline revealer is a SPAN like «0937XXX6013(نمایش کامل)»,
 * not a button — the click pass now covers it), then re-scans. Masked
 * placeholders can never match the digit-only pattern.
 */
async function extractContactInPage(cfg) {
  const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
  const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
  const REVEAL_LABEL_RE = /(نمایش.*(شماره|اطلاعات تماس|کامل)|اطلاعات تماس|مشاهده شماره|show.*(phone|contact))/i;
  const MASKED_RE = /09\d{2}[Xx*]{2,5}\d{2,4}/;
  const SESSION_LINK_RE = /\/session/i;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function toLatinDigits(value) {
    return String(value || "").replace(/[۰-۹٠-٩]/g, (ch) => {
      const p = PERSIAN_DIGITS.indexOf(ch);
      if (p >= 0) return String(p);
      const a = ARABIC_DIGITS.indexOf(ch);
      return a >= 0 ? String(a) : ch;
    });
  }

  function scanPhones(text) {
    const found = new Set();
    const s = toLatinDigits(text);
    // Digit-boundary lookarounds keep ids/dates/prices from matching.
    const re = /(?<!\d)(?:\+98|0098|98|0)?9\d{2}[-\s]?\d{3}[-\s]?\d{4}(?!\d)/g;
    for (const raw of s.match(re) || []) {
      let p = raw.replace(/[-\s]/g, "");
      if (p.startsWith("+98")) p = "0" + p.slice(3);
      else if (p.startsWith("0098")) p = "0" + p.slice(4);
      else if (p.startsWith("98") && p.length === 12) p = "0" + p.slice(2);
      else if (p.length === 10 && p.startsWith("9")) p = "0" + p;
      if (/^09\d{9}$/.test(p)) found.add(p);
    }
    return [...found];
  }

  function scanAll() {
    // 1) tel: links are the strongest signal.
    const tels = [];
    for (const a of document.querySelectorAll('a[href^="tel:"]')) {
      try { tels.push(decodeURIComponent(String(a.getAttribute("href") || ""))); }
      catch { /* skip malformed href */ }
    }
    let phones = [...new Set(tels.flatMap((t) => scanPhones(t)))];
    if (phones.length) return { phones, via: "tel" };
    // 2) rendered text.
    phones = scanPhones(document.body ? document.body.innerText : "");
    if (phones.length) return { phones, via: "text" };
    // 3) embedded page data — the SSR/RSC JSON often carries the contact
    //    field (verified live: the agency «consultant» object holds the FULL
    //    number in its slug even for anonymous visitors).
    let data = "";
    let budget = 2 * 1024 * 1024;
    for (const script of document.querySelectorAll("script")) {
      const t = String(script.textContent || "");
      if (!t || t.length > budget) continue;
      data += "\n" + t;
      budget -= t.length;
      if (budget <= 0) break;
    }
    phones = scanPhones(data);
    if (phones.length) return { phones, via: "data" };
    // 4) last resort — the whole document HTML catches numbers kept in
    //    attributes or in non-script elements the text pass missed.
    const html = document.documentElement ? String(document.documentElement.outerHTML || "") : "";
    if (html) {
      phones = scanPhones(html.length > 3 * 1024 * 1024 ? html.slice(0, 3 * 1024 * 1024) : html);
      if (phones.length) return { phones, via: "html" };
    }
    return { phones: [], via: "none" };
  }

  /** Visible, short controls whose label looks like a reveal control. */
  function collectRevealCandidates() {
    const candidates = [];
    for (const el of document.querySelectorAll('button, [role="button"], a[href], span')) {
      const label = toLatinDigits(el.textContent || "").replace(/[\s\u200c]+/g, " ").trim();
      if (!label || label.length > 60) continue;
      if (!REVEAL_LABEL_RE.test(label) && !MASKED_RE.test(label)) continue;
      const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
      if (rect && rect.width === 0 && rect.height === 0) continue;
      candidates.push(el);
    }
    // The span that itself carries the masked number («…(نمایش کامل)») is
    // Sheypoor's real inline revealer — try those first.
    return candidates.sort((a, b) => {
      const aMasked = MASKED_RE.test(toLatinDigits(a.textContent || "")) ? 0 : 1;
      const bMasked = MASKED_RE.test(toLatinDigits(b.textContent || "")) ? 0 : 1;
      return aMasked - bMasked;
    });
  }

  function sessionLinked(el) {
    const href = typeof el.getAttribute === "function" ? el.getAttribute("href") : null;
    return Boolean(href && SESSION_LINK_RE.test(String(href)));
  }

  async function scanUntil(durationMs) {
    const deadline = Date.now() + Math.max(500, durationMs);
    let scan = scanAll();
    while (scan.phones.length === 0 && Date.now() < deadline) {
      await sleep(500);
      scan = scanAll();
    }
    return scan;
  }

  const first = await scanUntil(cfg && cfg.settleMs ? cfg.settleMs : 8000);
  if (first.phones.length > 0) return { phones: first.phones, via: first.via, reason: "ok" };

  // Click the reveal controls one by one (masked-number span first, then the
  // «اطلاعات تماس» button) and re-scan after each click.
  const candidates = collectRevealCandidates();
  const tried = new Set();
  for (const el of candidates.slice(0, 2)) {
    if (!el || tried.has(el)) continue;
    tried.add(el);
    // A reveal control that points at /session means this visitor is NOT
    // logged in — report it instead of navigating the tab away.
    if (sessionLinked(el)) return { phones: [], via: "reveal", reason: "login_required" };
    try { el.click(); } catch { continue; }
    const scan = await scanUntil(cfg && cfg.afterClickMs ? cfg.afterClickMs : 6000);
    if (scan.phones.length > 0) {
      return { phones: scan.phones, via: scan.via + "+click", reason: "ok" };
    }
    // Anonymous visitors who click the inline revealer are navigated to the
    // login page — report that instead of a vague not_available.
    if (typeof location !== "undefined" && String(location.pathname || "").startsWith("/session")) {
      return { phones: [], via: "reveal", reason: "login_required" };
    }
  }
  return { phones: [], via: "none", reason: "not_available" };
}

/** Polls chrome.tabs until the tab finished loading (or the deadline passed). */
async function waitForTabComplete(tabId, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab && tab.status === "complete") return true;
    } catch {
      return false; // tab closed by the user / not reachable anymore
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

/**
 * ONE ad page at a time, in a real background tab of THIS browser. The tab
 * is always closed again; only the phone numbers Sheypoor itself rendered
 * for this visitor are reported. reason: ok | not_available |
 * login_required | invalid_url | busy | error_injection | error_tab
 */
let sheypoorTabBusy = false;
async function runSheypoorTabContact(adUrl) {
  const url = normalizeSheypoorAdUrl(adUrl);
  if (!url) return { reason: "invalid_url", phones: [] };
  if (sheypoorTabBusy) return { reason: "busy", phones: [] };
  sheypoorTabBusy = true;
  let tabId = null;
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab && typeof tab.id === "number" ? tab.id : null;
    if (tabId == null) return { reason: "error_tab", phones: [] };
    await waitForTabComplete(tabId, 20000);
    // Sheypoor redirects anonymous visitors to /session — report that
    // instead of scanning the login page (checked even when the load event
    // was late, because the redirect may already have happened).
    try {
      const current = await chrome.tabs.get(tabId);
      const path = current && current.url ? new URL(current.url).pathname : "";
      if (String(path).startsWith("/session")) return { reason: "login_required", phones: [] };
    } catch { /* tab already gone — the injection below surfaces it */ }
    // Even when the load event is late (slow page), the rendered DOM is
    // usually usable — extraction is still attempted instead of failing.
    const injections = await chrome.scripting.executeScript({
      target: { tabId },
      func: extractContactInPage,
      args: [{ settleMs: 8000, afterClickMs: 6000 }],
    });
    const value = injections && injections[0] ? injections[0].result : null;
    if (!value || typeof value !== "object") return { reason: "error_injection", phones: [] };
    const phones = Array.isArray(value.phones)
      ? value.phones.filter((p) => /^09\d{9}$/.test(String(p)))
      : [];
    if (value.reason === "ok" && phones.length > 0) return { reason: "ok", phones };
    if (value.reason === "login_required") return { reason: "login_required", phones: [] };
    return { reason: "not_available", phones: [] };
  } catch {
    return { reason: "error_tab", phones: [] };
  } finally {
    if (tabId != null) {
      try { await chrome.tabs.remove(tabId); } catch { /* already gone */ }
    }
    sheypoorTabBusy = false;
  }
}

async function sendRun(intentId, apiOrigin, needDivar) {
  const { enabled } = await chrome.storage.session.get("enabled");
  if (!enabled) return { ok: false, error: "ابتدا اتصال افزونه را از پنل فعال کنید." };

  let cookie = await getDivarCookieHeader();
  if (needDivar && (!cookie || !/(?:^|; )(?:token|sAccessToken|sFrontToken)=/.test(cookie))) {
    cookie = "";
    return { ok: false, error: "نشست دیوار پیدا نشد؛ در همان مرورگر وارد حساب دیوار شوید." };
  }
  const sheypoorCookie = await getSheypoorCookieHeader();

  try {
    const response = await fetch(`${apiOrigin}/api/admin/lead-crawler/extension/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intentId, cookie, sheypoorCookie })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: data?.error || data?.message || "اتصال به ویلاسنتو ناموفق بود." };
    const payload = data?.data || data?.result || data;
    const manifest = payload?.manifest || payload;
    const diagnostic = payload?.diagnostic || null; // single-ad diagnostic passthrough
    return { ok: true, result: { runId: manifest?.id || null, diagnostic } };
  } catch {
    return { ok: false, error: "ارتباط امن با ویلاسنتو برقرار نشد." };
  } finally {
    cookie = "";
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.channel !== CHANNEL) return false;

  // Reject messages not sent by the bridge running on a trusted site origin.
  const apiOrigin = resolveApiOrigin(sender);
  if (!apiOrigin) return false;

  (async () => {
    if (message.type === "PING") {
      const { enabled } = await chrome.storage.session.get("enabled");
      if (!enabled) return { ok: true, result: { enabled: false, sessionDetected: false, sheypoorSessionDetected: false } };
      const info = await getDivarSessionInfo();
      return { ok: true, result: { enabled: true, ...info } };
    }
    if (message.type === "CONNECT") {
      await chrome.storage.session.set({ enabled: true });
      const info = await getDivarSessionInfo();
      return { ok: true, result: { enabled: true, ...info } };
    }
    if (message.type === "DISCONNECT") {
      await chrome.storage.session.set({ enabled: false });
      return { ok: true, result: { enabled: false, sessionDetected: false, sheypoorSessionDetected: false } };
    }
    if (message.type === "RUN" && typeof message.intentId === "string") {
      return sendRun(message.intentId, apiOrigin, message.needDivar !== false);
    }
    if (message.type === "CONTACT_FETCH") {
      const token = typeof message.token === "string" ? message.token.trim() : "";
      if (!/^[A-Za-z0-9-]{4,40}$/.test(token)) return { ok: false, error: "کد آگهی نامعتبر است." };
      const { enabled } = await chrome.storage.session.get("enabled");
      if (!enabled) return { ok: false, error: "ابتدا اتصال افزونه را از پنل فعال کنید." };
      const contactUuid = typeof message.contactUuid === "string" ? message.contactUuid.trim().slice(0, 120) : "";
      try {
        return { ok: true, result: await fetchDivarContactInBrowser(token, contactUuid) };
      } catch {
        return { ok: false, error: "درخواست تماس از مرورگر ناموفق بود." };
      }
    }
    if (message.type === "SHEYPOOR_CONTACT_FETCH") {
      const { enabled } = await chrome.storage.session.get("enabled");
      if (!enabled) return { ok: false, error: "ابتدا اتصال افزونه را از پنل فعال کنید." };
      try {
        return { ok: true, result: await fetchSheypoorContactInBrowser(String(message.url ?? "")) };
      } catch {
        return { ok: false, error: "درخواست تماس شیپور از مرورگر ناموفق بود." };
      }
    }
    if (message.type === "TAB_SHEYPOOR_CONTACT") {
      const { enabled } = await chrome.storage.session.get("enabled");
      if (!enabled) return { ok: false, error: "ابتدا اتصال افزونه را از پنل فعال کنید." };
      try {
        return { ok: true, result: await runSheypoorTabContact(String(message.url ?? "")) };
      } catch {
        return { ok: false, error: "باز کردن صفحه آگهی در مرورگر ناموفق بود." };
      }
    }
    return { ok: false, error: "درخواست افزونه نامعتبر است." };
  })().then(sendResponse).catch(() => sendResponse({ ok: false, error: "خطای داخلی افزونه." }));
  return true;
});
