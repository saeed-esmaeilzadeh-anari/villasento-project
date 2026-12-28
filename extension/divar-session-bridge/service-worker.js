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
 * Browser-side Sheypoor contact retrieval (v1.1.1): Sheypoor renders the FULL
 * phone number into the ad page only for logged-in visitors, and its edge is
 * unreachable from datacenter egress (the anonymous server-side detail fetch
 * returns masked numbers only). Fetching the SAME page from THIS browser
 * (own session, own IP, real TLS) behaves exactly like normal browsing.
 * Nothing is logged or persisted here; only what Sheypoor itself serves to
 * this visitor is reported.
 */
function isSheypoorAdUrl(url) {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      (u.hostname === "sheypoor.com" || u.hostname.endsWith(".sheypoor.com"))
    );
  } catch {
    return false;
  }
}

async function fetchSheypoorContactInBrowser(adUrl) {
  if (!isSheypoorAdUrl(adUrl)) {
    return { reason: "invalid_url", phones: [], httpStatus: null };
  }
  const response = await fetch(adUrl, {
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
    return { ok: false, error: "درخواست افزونه نامعتبر است." };
  })().then(sendResponse).catch(() => sendResponse({ ok: false, error: "خطای داخلی افزونه." }));
  return true;
});
