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

function parseDivarContactResponse(res) {
  let data = null;
  try {
    data = res.json();
  } catch {
    /* non-json */
  }

  if (data?.hip_action) return { phones: [], reason: "captcha_required" };
  if (res.status === 401) return { phones: [], reason: "session_expired" };
  if (res.status === 403) {
    const type = data?.type || "";
    return { phones: [], reason: type === "LOGIN_REQUIRED" ? "login_required" : "blocked" };
  }
  if (res.status === 404) return { phones: [], reason: "contact_endpoint_not_found" };
  if (res.status === 410) return { phones: [], reason: "ad_unavailable" };
  if (res.status === 429) return { phones: [], reason: "rate_limited" };
  if (res.status !== 200) return { phones: [], reason: "error_" + res.status };

  const phones = extractPhones(JSON.stringify(data));
  return { phones, reason: phones.length ? "ok" : "not_available" };
}

/**
 * Retrieve public contact information using the current authenticated browser
 * session only. Current token/did sessions use an empty payload and Basic JWT.
 * If that contract returns 404, retry once with the observed legacy sAccessToken
 * + contact_uuid contract. No OTP automation, captcha bypass, or cookie logging.
 */
export async function fetchDivarPhones(token, contactUuid, cookie, opts = {}) {
  const { timeoutMs = 30000 } = opts;
  if (!cookie) return { phones: [], reason: "login_required" };

  const sessionJwt = readCookieValue(cookie, "token");
  const legacySessionToken = readCookieValue(cookie, "sAccessToken");
  const useCurrentSessionContract = Boolean(sessionJwt);
  if (!useCurrentSessionContract && !contactUuid) return { phones: [], reason: "no_contact" };

  const endpoint = `${API}/v8/postcontact/web/contact_info_v2/${token}`;
  const headers = {
    Accept: "application/json",
    Origin: WEB,
    Referer: `${WEB}/v/${token}`,
  };
  if (sessionJwt) headers.Authorization = `Basic ${sessionJwt}`;

  let res = await httpPostJson(
    endpoint,
    useCurrentSessionContract ? {} : { contact_uuid: contactUuid },
    { timeoutMs, cookie, headers }
  );
  let parsed = parseDivarContactResponse(res);

  // The token/did form is not accepted by every active session/API version.
  // Only retry 404, and only when the user's same browser session also contains
  // the legacy auth cookie and this exact ad supplies its own contact UUID.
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
    parsed = parseDivarContactResponse(res);
  }

  return parsed;
}
