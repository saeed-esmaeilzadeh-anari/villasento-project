/**
 * Divar source (divar.ir).
 *
 * Endpoints used (all verified against the live site, 2026-12):
 *  - POST https://api.divar.ir/v8/postlist/w/search          -> listing rows (POST_ROW widgets)
 *  - GET  https://api.divar.ir/v2/places/cities              -> full city list (id/name/slug)
 *  - GET  https://divar.ir/v/{token}                          -> SSR HTML containing
 *       window.__PRELOADED_STATE__ = { currentPost: { post: { seo, city, contact, sections } } }
 *  - POST https://api.divar.ir/v8/postcontact/web/contact_info_v2/{token}
 *       current session: body {} + token/did cookies + Authorization: Basic JWT
 *       legacy session fallback: body { contact_uuid } + legacy session cookies.
 *       No captcha/auth bypass is implemented; missing/expired authentication is reported.
 */
import { httpGet, httpPostJson, httpGetViaCurl, BlockedError } from './http.mjs';
import { extractPhones } from './util.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'https://api.divar.ir';
const WEB = 'https://divar.ir';

let citiesCache = null; // { cities: [{id, name, slug, parent}] }

/**
 * City list loader — fetched once from the public /v2/places/cities endpoint
 * and cached in memory plus a per-host temp file. (Replaces the previously
 * bundled 84KB asset so the repo stays lean; city resolution needs network
 * on first use only.)
 */
export async function ensureDivarCities() {
  if (citiesCache?.cities?.length) return citiesCache;
  const cacheFile = path.join(tmpdir(), 'villasento-divar-cities.json');
  try {
    citiesCache = JSON.parse(await readFile(cacheFile, 'utf8'));
    if (citiesCache?.cities?.length) return citiesCache;
  } catch { /* no cache file yet */ }
  const res = await httpGet(`${API}/v2/places/cities`, { timeoutMs: 20000 });
  if (res.status !== 200) throw new Error(`دریافت فهرست شهرهای دیوار ناموفق بود: HTTP ${res.status}`);
  const data = res.json();
  citiesCache = {
    cities: (data.cities || []).map((c) => ({ id: c.id, name: c.name, slug: c.slug, parent: c.parent ?? null })),
  };
  try { await writeFile(cacheFile, JSON.stringify(citiesCache), 'utf8'); } catch { /* best-effort */ }
  return citiesCache;
}

/** Test hook: seed the in-memory cache without network (offline test suites). */
export function _setDivarCitiesForTests(list) {
  citiesCache = { cities: list };
}

/** Search a city list by English slug, numeric id or Persian name (exact hits ranked first). */
export function pickDivarCities(cities, query, limit = 8) {
  const raw = String(query || '').trim();
  const q = raw.toLowerCase();
  if (q.length < 2 && !/^\d+$/.test(q)) return []; // single-digit numeric ids are valid (Tehran = 1)
  const starts = [];
  const includes = [];
  for (const c of cities || []) {
    const slug = String(c.slug || '').toLowerCase();
    const name = String(c.name || '');
    if (slug === q || String(c.id) === q || name === raw) starts.push(c);
    else if (slug.startsWith(q) || slug.includes(q)) includes.push(c);
    else if (name.startsWith(raw) || name.includes(raw)) includes.push(c);
    if (starts.length + includes.length >= 200) break;
  }
  return [...starts, ...includes].slice(0, limit);
}

/** Resolve a city query (english slug or Persian name) to the city record. */
export async function resolveDivarCity(query) {
  const { cities } = await ensureDivarCities();
  const hits = pickDivarCities(cities, query, 1);
  if (!hits.length) return null;
  const raw = String(query || '').trim();
  const q = raw.toLowerCase();
  const exact = hits.find((c) => String(c.slug).toLowerCase() === q || String(c.id) === q || c.name === raw);
  return exact ?? hits[0];
}

/** Normalize one postlist/w/search response body. Exported for offline tests. */
export function parseDivarSearchResponse(data) {
  const top = data.list_top_widgets || [];
  const blocking = top.find((w) => w?.widget_type === 'BLOCKING_VIEW');
  if (blocking) {
    throw new BlockedError(503, `${API}/v8/postlist/w/search`);
  }

  const rows = [];
  for (const w of data.list_widgets || []) {
    if (w?.widget_type !== 'POST_ROW') continue;
    const d = w.data || {};
    if (!d.token) continue;
    rows.push({
      token: d.token,
      title: d.title || '',
      priceText: d.middle_description_text || '',
      district: d.bottom_description_text || '',
      cityPersian: d?.action?.payload?.web_info?.city_persian || '',
      imageUrl: d.image_url || '',
    });
  }
  const pd = data.pagination?.data || {};
  return {
    rows,
    lastPostDate: pd.last_post_date || null,
    hasNextPage: Boolean(data.pagination?.has_next_page),
  };
}

/**
 * One page of the post list. Returns
 * { rows: [{token,title,priceText,district,cityPersian,imageUrl}], lastPostDate, hasNextPage }
 */
export async function searchDivarPosts({ cityIds, category, lastPostDate, timeoutMs = 30000 }) {
  const search_data = { form_data: { data: { category: { str: { value: category } } } } };
  if (lastPostDate) search_data.last_post_date = lastPostDate;
  const body = {
    city_ids: cityIds.map(String),
    search_data,
    disable_recommendation: false,
  };
  const res = await httpPostJson(`${API}/v8/postlist/w/search`, body, { timeoutMs });
  if (res.status !== 200) throw new Error(`دیوار جستجو ناموفق: HTTP ${res.status}`);
  return parseDivarSearchResponse(res.json());
}

/** Extract the first balanced JSON value starting at `start` (handles trailing JS after the JSON). */
export function extractFirstJson(text, start) {
  let i = start;
  while (i < text.length && text[i] !== '{' && text[i] !== '[') i++;
  if (i >= text.length) throw new Error('JSON شروع نشد');
  const stack = [];
  let inStr = false;
  let esc = false;
  for (let j = i; j < text.length; j++) {
    const ch = text[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') {
      const open = stack.pop();
      if ((ch === '}' && open !== '{') || (ch === ']' && open !== '[')) {
        throw new Error('JSON نامتوازن');
      }
      if (stack.length === 0) {
        return JSON.parse(text.slice(i, j + 1));
      }
    }
  }
  throw new Error('JSON ناتمام');
}

/** Pull `window.__PRELOADED_STATE__ = {...}` out of a Divar SSR page. */
export function extractPreloadedState(html) {
  const marker = '__PRELOADED_STATE__';
  const i = html.indexOf(marker);
  if (i < 0) throw new Error('PRELOADED_STATE در صفحه نیست (احتمالا صفحه خطا/مسدود)');
  return extractFirstJson(html, i);
}

/** Pull JSON-LD Product blocks (they carry the numeric price). */
export function extractLdProducts(html) {
  const products = [];
  const re = /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    try {
      const d = JSON.parse(m[1]);
      const arr = Array.isArray(d) ? d : [d];
      for (const item of arr) {
        if (item?.['@type'] === 'Product') products.push(item);
      }
    } catch {
      /* ignore malformed blocks */
    }
  }
  return products;
}

function widgetRowsFromSection(section, { skipDescriptions = true } = {}) {
  const attrs = [];
  const descriptions = [];
  const walk = (widgets) => {
    for (const w of widgets || []) {
      const dto = w?.dto || w; // normalized widgets wrap real payload in .dto
      const type = dto?.widget_type || w?.widgetType;
      const d = dto?.data || {};
      if (type === 'GROUP_INFO_ROW' && Array.isArray(d.items)) {
        for (const it of d.items) {
          if (it?.title != null && it?.value != null) attrs.push({ k: it.title, v: String(it.value) });
        }
      } else if ((type === 'UNEXPANDABLE_ROW' || type === 'POST_DATA_ROW' || type === 'EXPANDABLE_ROW') && d.title != null && d.value != null) {
        attrs.push({ k: d.title, v: String(d.value) });
      } else if (type === 'DESCRIPTION_ROW' && d.text) {
        descriptions.push(d.text);
      } else if (type === 'EXPANDABLE_SECTION' && Array.isArray(d.widget_list)) {
        walk(d.widget_list);
      }
    }
  };
  walk(section);
  return { attrs, descriptions };
}

/**
 * Normalize a parsed __PRELOADED_STATE__ + JSON-LD products into a lead row.
 */
export function parseDivarState(state, ldProducts = []) {
  const cp = state?.currentPost || {};
  const httpErr = state?.httpError || {};
  if (httpErr.is404) return { status: 'not_found' };
  if (httpErr.is410) return { status: 'deleted' };
  const post = cp.post;
  if (!post) return { status: cp.renderPostSuccess === false ? 'not_found' : 'error' };

  const sections = post.sections || {};
  const titleSec = widgetRowsFromSection(sections.TITLE, { skipDescriptions: false });
  // publish time lives in a DESCRIPTION_ROW inside the TITLE section
  const publishLine = titleSec.descriptions.find((t) => t.includes('انتشار آگهی')) || '';

  const descSec = widgetRowsFromSection(sections.DESCRIPTION);
  const description = descSec.descriptions.sort((a, b) => b.length - a.length)[0] || post.seo?.description || '';

  const listSec = widgetRowsFromSection(sections.LIST_DATA);

  const images = [];
  for (const w of sections.IMAGE || []) {
    const dto = w?.dto || w;
    if ((dto?.widget_type || w?.widgetType) === 'IMAGE_CAROUSEL') {
      for (const item of dto?.data?.items || []) {
        const u = item?.image?.url || item?.image_url;
        if (u) images.push(u);
      }
    }
  }

  let priceText = '';
  let priceAmount = null;
  for (const w of sections.PRICE || []) {
    const dto = w?.dto || w;
    const d = dto?.data || {};
    if (d.text) priceText = d.text;
    if (d.price != null) priceAmount = Number(d.price) || null;
  }
  if (priceAmount == null) {
    const prod = ldProducts[0];
    const p = prod?.offers?.price;
    if (p != null) {
      priceAmount = Number(p) || null;
      if (!priceText && priceAmount != null) priceText = String(priceAmount) + ' تومان';
    }
  }

  const contact = post.contact || {};
  const contactUuid = contact.contactUUID || contact.contact_uuid || null;
  const hideContact = contact.hide_contact_button === true || contact.hide_contact_button === 'True';

  return {
    status: 'ok',
    source: 'divar',
    code: post.token,
    title: post.seo?.webInfo?.title || post.seo?.title || '',
    city: post.city?.name || post.seo?.webInfo?.city_persian || '',
    citySlug: post.city?.slug || '',
    district: post.seo?.webInfo?.district_persian || '',
    category: post.category || '',
    postedAt: publishLine ? publishLine.replace(/\n/g, ' | ') : '',
    priceText,
    priceAmount,
    description,
    attributes: listSec.attrs,
    images,
    contactUuid,
    hideContact,
    link: `${WEB}/v/${post.token}`,
  };
}

/** Fetch + parse one Divar post detail page. 404/410 pages are parsed into status as well.
 * Uses the system curl for the HTML (Divar serves degraded pages to non-browser
 * HTTP stacks) with a transparent fallback to fetch when curl is unavailable. */
export async function fetchDivarPost(token, opts = {}) {
  const { timeoutMs = 30000 } = opts;
  const url = `${WEB}/v/${token}`;
  let status, html;
  const viaCurl = await httpGetViaCurl(url, { timeoutMs });
  if (viaCurl && viaCurl.status >= 200 && viaCurl.status < 400) {
    status = viaCurl.status;
    html = viaCurl.text();
  } else if (viaCurl && (viaCurl.status === 404 || viaCurl.status === 410)) {
    return { status: viaCurl.status === 404 ? 'not_found' : 'deleted' };
  } else if (viaCurl && (viaCurl.status === 403 || viaCurl.status === 429)) {
    // curl receives the real status even when the page is degraded — report it
    // as access blocking instead of a misleading "structure changed" error.
    throw new BlockedError(viaCurl.status, url);
  } else {
    const res = await httpGet(url, { timeoutMs });
    if (res.status === 404 || res.status === 410) return { status: res.status === 404 ? 'not_found' : 'deleted' };
    if (res.status !== 200) throw new Error(`دیوار جزئیات ناموفق: HTTP ${res.status}`);
    status = res.status;
    html = res.text();
  }
  let state, products = [];
  try {
    state = extractPreloadedState(html);
    products = extractLdProducts(html);
  } catch {
    return { status: 'error', error: 'ساختار صفحه جزئیات تغییر کرده است' };
  }
  return parseDivarState(state, products);
}

/**
 * Ask Divar for the ad's contact info (phone).
 * Requires the user's own logged-in Divar session cookie (optional).
 * Never bypasses captcha/auth: on HIP challenge we report `captcha_required`.
 */
function readCookieValue(cookieHeader, name) {
  const prefix = `${name}=`;
  for (const part of String(cookieHeader || '').split(';')) {
    const item = part.trim();
    if (item.startsWith(prefix)) return item.slice(prefix.length);
  }
  return '';
}

function cookieSubset(cookieHeader, names) {
  const allowed = new Set(names);
  return String(cookieHeader || "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => {
      const equals = part.indexOf("=");
      return equals > 0 && allowed.has(part.slice(0, equals));
    })
    .join("; ");
}

/**
 * Privacy-safe classification of one Divar contact_info_v2 response.
 *
 * Taxonomy (reason) uses ONLY what Divar actually returned — never guessed:
 *   ok | login_required | session_expired | captcha_required | rate_limited
 *   contact_not_available | contact_restricted | unknown_access_denied
 *   endpoint_contract_mismatch | ad_unavailable | error_<status>
 *
 * The companion `diagnostics` object carries metadata only: HTTP status,
 * Divar response `type`, short error code, auth-recognition and captcha flags,
 * which contract was used. It NEVER contains cookie values, tokens, JWTs,
 * OTP codes or phone numbers, and is safe to log/persist.
 */
const SAFE_TOKEN_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

function safeType(v) {
  const s = String(v ?? "").trim();
  return SAFE_TOKEN_RE.test(s) ? s : null;
}

function classifyContactResponse(res, contract) {
  let data = null;
  try {
    data = res.json();
  } catch {
    /* non-json body */
  }

  const diagnostics = {
    httpStatus: res.status,
    responseType: safeType(data?.type),
    errorCode: safeType(data?.error_code) ?? safeType(data?.error?.code),
    authRecognized: null, // true = Divar accepted the session, false = rejected, null = unknowable
    sessionExpired: false,
    captcha: false,
    contactActionAvailable: null,
    contract: contract ?? null,
    restricted: false,
  };

  const finish = (reason, patch = {}) => {
    Object.assign(diagnostics, patch);
    return { phones: [], reason, diagnostics };
  };

  const type = String(data?.type || "");

  // Human-verification challenge (HIP) — never bypassed.
  if (data?.hip_action || /CAPTCHA/i.test(type)) {
    diagnostics.captcha = true;
    return finish("captcha_required", { restricted: true, authRecognized: true });
  }
  if (res.status === 401) {
    return finish("session_expired", { authRecognized: false, sessionExpired: true });
  }
  if (res.status === 403) {
    diagnostics.restricted = true;
    diagnostics.authRecognized = false;
    if (type === "LOGIN_REQUIRED") return finish("login_required");
    if (/RATE|LIMIT/i.test(type)) return finish("rate_limited");
    if (type) return finish("contact_restricted");
    return finish("unknown_access_denied"); // 403 with no usable body
  }
  if (res.status === 404) {
    // Divar answers 404 both for "this ad has no contact object" (ad-level,
    // session is fine) and for a contract/session mismatch.
    diagnostics.authRecognized = true;
    if (type === "CONTACT_NOT_FOUND" || type === "NOT_FOUND") {
      return finish("contact_not_available");
    }
    return finish("endpoint_contract_mismatch");
  }
  if (res.status === 410) {
    return finish("ad_unavailable", { authRecognized: true });
  }
  if (res.status === 429) {
    return finish("rate_limited", { restricted: true });
  }
  if (res.status !== 200) {
    return finish("error_" + res.status);
  }

  // 200 — session was recognized by definition.
  diagnostics.authRecognized = true;
  const phones = extractPhones(JSON.stringify(data));
  return phones.length
    ? { phones, reason: "ok", diagnostics }
    : finish("contact_not_available");
}

/** Test/exported hook — direct access to the classifier for offline suites. */
export function _parseDivarContactResponseForTests(res, contract) {
  return classifyContactResponse(res, contract);
}

function decodeJwtExp(jwt) {
  try {
    const part = String(jwt || "").split(".")[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
    return Number.isFinite(json?.exp) ? Number(json.exp) : null;
  } catch {
    return null;
  }
}

/**
 * Inspect a Divar session cookie header WITHOUT exposing any secret.
 * Returns only cookie-name booleans and JWT expiry timing derived from the
 * `token` (preferred) or `sAccessToken` payload — never the values themselves.
 * Used for pre-flight checks so an expired session is detected before any
 * request and never silently replaces a valid one.
 */
export function inspectDivarSession(cookie) {
  const names = String(cookie || "")
    .split(";")
    .map((p) => p.trim().split("=")[0])
    .filter(Boolean);
  const token = readCookieValue(cookie, "token");
  const legacy = readCookieValue(cookie, "sAccessToken");
  const front = readCookieValue(cookie, "sFrontToken");
  const did = readCookieValue(cookie, "did");
  const jwt = token || legacy;
  const exp = decodeJwtExp(jwt);
  const now = Math.floor(Date.now() / 1000);
  return {
    cookieNamesPresent: names,
    hasCurrentSession: Boolean(token),
    hasLegacySession: Boolean(legacy),
    hasFrontToken: Boolean(front),
    hasDid: Boolean(did),
    sessionExpiresAt: exp, // unix seconds | null (not a JWT → unknown)
    sessionExpired: exp != null && exp <= now,
    sessionExpiresInSeconds: exp != null ? exp - now : null,
  };
}

/**
 * Retrieve public contact information using the current authenticated browser
 * session only. Current token/did sessions use an empty payload and Basic JWT.
 * If that contract returns 404, retry ONCE with the observed legacy sAccessToken
 * + contact_uuid contract (documented, bounded fallback — never retried after
 * an explicit access restriction such as 403/429/captcha).
 * No OTP automation, captcha bypass, or cookie logging anywhere.
 */
export async function fetchDivarPhones(token, contactUuid, cookie, opts = {}) {
  const { timeoutMs = 30000 } = opts;
  if (!cookie) {
    return {
      phones: [],
      reason: "login_required",
      diagnostics: {
        httpStatus: null, responseType: null, errorCode: null,
        authRecognized: false, sessionExpired: false, captcha: false,
        contactActionAvailable: null, contract: null, restricted: false,
      },
    };
  }

  const session = inspectDivarSession(cookie);
  const sessionJwt = readCookieValue(cookie, "token");
  const legacySessionToken = readCookieValue(cookie, "sAccessToken");
  const useCurrentSessionContract = Boolean(sessionJwt);

  // Expired sessions are rejected BEFORE any network request: never silently
  // replace a valid session with an expired one, never hammer a dead session.
  if (session.sessionExpired) {
    return {
      phones: [],
      reason: "session_expired",
      diagnostics: {
        httpStatus: null, responseType: null, errorCode: null,
        authRecognized: false, sessionExpired: true, captcha: false,
        contactActionAvailable: null,
        contract: useCurrentSessionContract ? "current" : legacySessionToken ? "legacy" : null,
        restricted: false,
      },
    };
  }

  if (!useCurrentSessionContract && !contactUuid) {
    return {
      phones: [],
      reason: "no_contact",
      diagnostics: {
        httpStatus: null, responseType: null, errorCode: null,
        authRecognized: null, sessionExpired: false, captcha: false,
        contactActionAvailable: false, contract: null, restricted: false,
      },
    };
  }

  const endpoint = `${API}/v8/postcontact/web/contact_info_v2/${token}`;
  const headers = {
    Accept: "application/json",
    Origin: WEB,
    Referer: `${WEB}/v/${token}`,
  };
  if (sessionJwt) headers.Authorization = `Basic ${sessionJwt}`;

  const contract = useCurrentSessionContract ? "current" : "legacy";
  let res = await httpPostJson(
    endpoint,
    useCurrentSessionContract ? {} : { contact_uuid: contactUuid },
    { timeoutMs, cookie, headers }
  );
  let parsed = classifyContactResponse(res, contract);

  // The token/did form is not accepted by every active session/API version.
  // Only retry a 404 (ad/contract level — safe), and only when the user's same
  // browser session also contains the legacy auth cookie and this exact ad
  // supplies its own contact UUID. Restricted outcomes are never retried.
  if (
    useCurrentSessionContract &&
    res.status === 404 &&
    contactUuid &&
    legacySessionToken
  ) {
    const legacyHeaders = { ...headers };
    delete legacyHeaders.Authorization;
    const legacyCookie = cookieSubset(cookie, ["sAccessToken", "player_id"]) || `sAccessToken=${legacySessionToken}`;
    res = await httpPostJson(
      endpoint,
      { contact_uuid: contactUuid },
      { timeoutMs, cookie: legacyCookie, headers: legacyHeaders }
    );
    parsed = classifyContactResponse(res, "legacy");
  }

  return parsed;
}
