/**
 * Sheypoor source (www.sheypoor.com).
 *
 * Sheypoor is a Next.js App Router site: every search/detail page embeds the full
 * React Server Component (flight) payload in `self.__next_f.push([1,"…"])` literals.
 * The payload contains complete listing objects:
 *   { "type":"special"|"vip"|"shop"|"normal", "id":"460764027",
 *     "attributes": { title, url, timePassedLabel, price[{amount}], location,
 *                     telephone (masked in list pages, FULL on detail pages),
 *                     images.thumbnails, imageCount, categories[] },
 *     "fullAttributes": [ {key, value, icon_caption} ],
 *     "description": "…", "geo": {lat, lon} }
 * Listings appear either as standalone objects or inside
 * {"type":"listingGroup","items":[…]} groups, and depending on the page they sit
 * either directly in the flight payload (plain quotes) or inside an embedded
 * JSON-string (escaped quotes) — we scan for BOTH forms.
 *
 * Contact visibility (verified live, 2026-12): anonymous visitors get a MASKED
 * phone (e.g. "0905XXX6525" under the modern `phone` field) and the reveal
 * button redirects to /session — Sheypoor shows the full number only to
 * LOGGED-IN visitors, server-side rendered. Passing the operator's own
 * Sheypoor session cookie (relayed by the extension, in-memory only) makes
 * the SSR payload carry the real number; masked values are never
 * reconstructed here.
 *
 * All fields the user asked for (title, post time, default category specs,
 * description, link, price, phone) come out of these objects.
 */
import { httpGet, httpGetViaCurl, BlockedError } from './http.mjs';
import { extractPhones } from './util.mjs';

const WEB = 'https://www.sheypoor.com';

/** Extract (and JSON-parse) every self.__next_f.push([1,"…"]) string literal from the HTML. */
export function extractFlightChunks(html) {
  const chunks = [];
  const marker = 'self.__next_f.push([1,';
  let i = 0;
  while (true) {
    i = html.indexOf(marker, i);
    if (i < 0) break;
    let j = i + marker.length;
    while (j < html.length && /\s/.test(html[j])) j++;
    if (html[j] !== '"') {
      i += marker.length;
      continue;
    }
    const buf = [];
    let k = j + 1;
    while (k < html.length) {
      const ch = html[k];
      if (ch === '\\') {
        buf.push(ch);
        if (k + 1 < html.length) buf.push(html[k + 1]);
        k += 2;
        continue;
      }
      if (ch === '"') break;
      buf.push(ch);
      k++;
    }
    try {
      chunks.push(JSON.parse('"' + buf.join('') + '"'));
    } catch {
      /* skip malformed chunk */
    }
    i = k;
  }
  return chunks;
}

/** First balanced JSON object at/after `start` (string-aware brace scan), or null. */
function tryParseObjectAt(text, start) {
  let i = start;
  while (i < text.length && text[i] !== '{') i++;
  if (i >= text.length) return null;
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
        try {
          return JSON.parse(text.slice(i, j + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/**
 * Decode the flight-level STRING VALUE that encloses `markerIndex` inside `text`
 * and JSON-parse it. Returns { value, start, end } | null (value: object|string).
 */
function peelEnclosingJsonString(text, markerIndex, depth = 0) {
  if (depth > 4) return null;
  // 1) opening delimiter of the enclosing string (a quote not preceded by `\`)
  let i = markerIndex;
  while (i >= 0 && markerIndex - i < 600000) {
    if (text[i] === '"') {
      let bs = 0;
      let j = i - 1;
      while (j >= 0 && text[j] === '\\') {
        bs++;
        j--;
      }
      if (bs % 2 === 0) break;
    }
    i--;
  }
  if (i < 0) return null;
  const start = i + 1;
  // 2) closing delimiter, consuming `\X` pairs
  let k = start;
  let end = -1;
  while (k < text.length) {
    const ch = text[k];
    if (ch === '\\') {
      k += 2;
      continue;
    }
    if (ch === '"') {
      end = k;
      break;
    }
    k++;
  }
  if (end < 0) return null;
  // 3) decode exactly ONE JSON-string layer (keeps `\n` etc. as proper escapes)
  let decoded;
  try {
    decoded = JSON.parse('"' + text.slice(start, end) + '"');
  } catch {
    return null;
  }
  return { value: decoded, start, end };
}

/** Deep-walk any JSON node and collect listing-like objects (id + attributes.title/url). */
function deepCollect(node, out, seenNodes, seenIds) {
  if (!node || typeof node !== 'object' || seenNodes.has(node)) return;
  seenNodes.add(node);
  if (Array.isArray(node)) {
    for (const x of node) deepCollect(x, out, seenNodes, seenIds);
    return;
  }
  if (node.id != null && node.attributes?.title && node.attributes?.url) {
    const key = String(node.id);
    if (!seenIds.has(key)) {
      seenIds.add(key);
      out.push(node);
    }
  }
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') deepCollect(v, out, seenNodes, seenIds);
  }
}

function pushListing(obj, out, seenIds) {
  if (!obj?.attributes?.title || !obj?.attributes?.url || obj.id == null) return;
  const key = String(obj.id);
  if (seenIds.has(key)) return;
  seenIds.add(key);
  out.push(obj);
}

/**
 * Scan a raw flight payload for listings at ANY escape depth:
 *  - plain-quote objects parsed in place
 *  - escaped-quote objects peeled out of their enclosing flight string, then re-scanned
 * Each distinct enclosing string is peeled only once (ranges are skipped afterwards).
 */
export function extractListingObjects(payload) {
  const out = [];
  const seenIds = new Set();
  const plainRe = /\{"type":"[a-zA-Z_]+"/g;
  const escRe = /\{\\"type\\":\\"[a-zA-Z_]+\\"/g;

  const visit = (text, depth) => {
    if (depth > 4 || !text || text.length > 2_000_000) return;

    // 1) plain-quote objects
    plainRe.lastIndex = 0;
    let m;
    while ((m = plainRe.exec(text))) {
      const obj = tryParseObjectAt(text, m.index);
      if (!obj) continue;
      if (obj.type === 'listingGroup' && Array.isArray(obj.items)) {
        for (const it of obj.items) pushListing(it, out, seenIds);
      } else {
        pushListing(obj, out, seenIds);
      }
    }

    // 2) escaped-quote objects → peel each DISTINCT enclosing string once, recurse
    const peeledRanges = [];
    const insidePeeled = (idx) => peeledRanges.some(([s, e]) => idx >= s && idx < e);
    escRe.lastIndex = 0;
    let m2;
    while ((m2 = escRe.exec(text))) {
      if (insidePeeled(m2.index)) continue;
      const peeled = peelEnclosingJsonString(text, m2.index, depth);
      if (!peeled) continue;
      peeledRanges.push([peeled.start, peeled.end]);
      // skip the scanner ahead of this string so we don't rescan its interior markers
      escRe.lastIndex = Math.max(escRe.lastIndex, peeled.end);
      if (typeof peeled.value === 'string') {
        visit(peeled.value, depth + 1);
      } else if (typeof peeled.value === 'object') {
        deepCollect(peeled.value, out, new Set(), seenIds);
      }
    }
  };

  visit(String(payload), 0);
  return out;
}

/** First non-React-artifact phone-ish field of a detail object ($undefined guards). */
function firstPhoneField(obj) {
  const a = obj?.attributes || {};
  for (const candidate of [a.telephone, obj.phone, obj.telephone]) {
    const s = String(candidate ?? '');
    if (s && !s.startsWith('$')) return s;
  }
  return '';
}

function normalizeListing(obj) {
  const a = obj.attributes || {};
  const priceArr = Array.isArray(a.price) ? a.price : [];
  const categories = Array.isArray(a.categories) ? a.categories : [];
  const thumb = a.images?.thumbnails || {};
  const fullAttributes = Array.isArray(obj.fullAttributes) ? obj.fullAttributes : [];
  return {
    source: 'sheypoor',
    code: String(obj.id ?? ''),
    title: a.title || '',
    link: a.url || '',
    postedAt: a.timePassedLabel || '',
    priceText: priceArr[0]?.amount ?? '',
    location: a.location || '',
    phoneMasked: firstPhoneField(obj),
    imageCount: a.imageCount ?? 0,
    imageThumb: thumb.landscape || thumb.round || '',
    categoryName: categories[categories.length - 1]?.name || '',
    description: String(obj.description || '').replace(/\\n/g, '\n').replace(/\\'/g, "'"),
    attributes: fullAttributes
      .filter((x) => x?.key != null && x?.value != null)
      .map((x) => ({ k: x.key, v: String(x.value) })),
    status: 'ok',
  };
}

function mergeDetailWithSearchCandidate(detailRow, fallback = {}) {
  const hasValue = (value) => value !== undefined && value !== null && value !== "";
  return {
    ...fallback,
    ...detailRow,
    title: hasValue(detailRow.title) ? detailRow.title : fallback.title || "",
    link: hasValue(detailRow.link) ? detailRow.link : fallback.link || "",
    postedAt: hasValue(detailRow.postedAt) ? detailRow.postedAt : fallback.postedAt || "",
    priceText: hasValue(detailRow.priceText) ? detailRow.priceText : fallback.priceText ?? "",
    location: hasValue(detailRow.location) ? detailRow.location : fallback.location || "",
    categoryName: hasValue(detailRow.categoryName) ? detailRow.categoryName : fallback.categoryName || "",
    description: hasValue(detailRow.description) ? detailRow.description : fallback.description || "",
    attributes: Array.isArray(detailRow.attributes) && detailRow.attributes.length
      ? detailRow.attributes
      : Array.isArray(fallback.attributes) ? fallback.attributes : [],
  };
}

/** One search page: GET /s/{cityPath}/{category}[?page=N] -> normalized rows. */
export async function searchSheypoor({ cityPath, category, page = 1, timeoutMs = 45000 }) {
  const suffix = page > 1 ? `?page=${page}` : '';
  const url = `${WEB}/s/${encodeURIComponent(cityPath)}/${encodeURIComponent(category)}${suffix}`;
  const res = await httpGet(url, { timeoutMs });
  if (res.status === 404) return { rows: [], url, notFound: true };
  if (res.status !== 200) throw new Error(`شیپور جستجو ناموفق: HTTP ${res.status}`);
  const payload = extractFlightChunks(res.text()).join('');
  const objs = extractListingObjects(payload);
  const rows = objs.map(normalizeListing).filter((r) => r.code && r.title);
  return { rows, url, notFound: false };
}

function scoreImageUrl(u) {
  const m = String(u).match(/\/(\d+)x(\d+)_[A-Za-z]+\//);
  if (!m) return 0;
  return Number(m[1]) * Number(m[2]);
}

/** Pick the biggest variant per unique image (same ad id + same file hash). */
export function bestImagesFromText(text, adId) {
  const urls = String(text).match(/https:\/\/cdn\.sheypoor\.com\/imgs\/[^\s"'\\]+/g) || [];
  const byHash = new Map();
  for (const u of urls) {
    if (adId && !u.includes(`/${adId}_`) && !u.includes(`/${adId}/`)) continue;
    // file name pattern: {adId}_{imageHash}.{ext} — the hash identifies one photo
    const hash = (u.match(/\/\d+_([0-9a-f]{6,})\.(?:webp|jpe?g|png)/i) || [])[1];
    const key = hash || u;
    const prev = byHash.get(key);
    if (!prev || scoreImageUrl(u) > scoreImageUrl(prev)) byHash.set(key, u);
  }
  return [...byHash.values()];
}

const PHONE_FIELD_KEYS = /^(?:telephone|phone|mobile|cellphone|cell_phone|contactphone|contactnumber|phone_number|phonenumber|mobile_number|mobilenumber|tel)$/i;

function collectPublicPhoneFields(node, out = [], seen = new Set(), depth = 0) {
  if (!node || typeof node !== "object" || seen.has(node) || depth > 8) return out;
  seen.add(node);

  if (Array.isArray(node)) {
    for (const item of node) collectPublicPhoneFields(item, out, seen, depth + 1);
    return out;
  }

  for (const [key, value] of Object.entries(node)) {
    if (typeof value === "string" && PHONE_FIELD_KEYS.test(key)) {
      out.push(value);
    } else if (value && typeof value === "object") {
      collectPublicPhoneFields(value, out, seen, depth + 1);
    }
  }
  return out;
}

function publicPhonesForListing(main) {
  // Extract only contact fields contained in the exact matched ad object.
  // Never scan the complete page for phone-like strings: recommendations,
  // consultant cards and adjacent ads may belong to different sellers.
  const values = [
    firstPhoneField(main),
    ...collectPublicPhoneFields(main),
  ];

  // Some detail payload versions expose the public phone under a Persian
  // full-attribute label instead of an English JSON field.
  for (const item of main?.fullAttributes || []) {
    if (/(?:شماره|تلفن|موبایل|تماس)/i.test(String(item?.key || "")) && item?.value != null) {
      values.push(String(item.value));
    }
  }

  const found = new Set();
  for (const value of values) {
    const raw = String(value || "").trim();
    if (!raw || raw.startsWith("$")) continue; // "$undefined" React artifacts
    if (/[*xX•]/.test(raw)) continue; // never reconstruct a masked value
    for (const phone of extractPhones(raw)) found.add(phone);
  }
  return [...found];
}

function detailUrlHasAdId(value, adId) {
  if (!value || !adId) return false;
  try {
    const pathname = new URL(String(value), WEB).pathname;
    const cleanPath = pathname.replace(/\/+$/, "");
    const id = String(adId);
    return cleanPath.endsWith(`-${id}.html`) || cleanPath.endsWith(`/${id}.html`) || cleanPath.endsWith(`/${id}`) || cleanPath.endsWith(`-${id}`);
  } catch {
    return false;
  }
}

function detailObjectLooksLikeListing(node) {
  if (!node || typeof node !== "object") return false;
  const attributes = node.attributes && typeof node.attributes === "object" ? node.attributes : node;
  const id = node.id ?? node.adId ?? node.ad_id ?? node.postId ?? node.post_id ??
    node.listingId ?? node.listing_id ?? attributes.id;
  const title = attributes.title || node.title || node.name || node.headline;
  const url = attributes.url || node.url || node.canonicalUrl || node.canonical_url || node.link;
  return id != null && Boolean(title) && Boolean(url);
}

function detailObjectMatchesAd(node, adId) {
  if (!node || typeof node !== "object" || !adId) return false;
  const attributes = node.attributes && typeof node.attributes === "object" ? node.attributes : {};
  const ids = [
    node.id, node.adId, node.ad_id, node.postId, node.post_id, node.listingId, node.listing_id,
    attributes.id, attributes.adId, attributes.ad_id, attributes.postId, attributes.post_id,
  ];
  if (ids.some((value) => value != null && String(value) === String(adId))) return true;
  const urls = [attributes.url, node.url, node.canonicalUrl, node.canonical_url, node.link];
  return urls.some((url) => detailUrlHasAdId(url, adId));
}

function adaptDetailObject(node, adId, adUrl, expectedTitle) {
  if (!node || typeof node !== "object") return null;
  const sourceAttributes = node.attributes && typeof node.attributes === "object"
    ? node.attributes
    : node;
  const matchesRequestedAd = Boolean(adId && detailObjectMatchesAd(node, adId));
  const title = sourceAttributes.title || node.title || node.name || node.headline ||
    (matchesRequestedAd ? expectedTitle : "");
  const url = sourceAttributes.url || node.url || node.canonicalUrl || node.canonical_url || node.link ||
    (matchesRequestedAd ? adUrl : "");
  if (!title || !url) return null;

  return {
    ...node,
    id: String(node.id ?? node.adId ?? node.ad_id ?? sourceAttributes.id ?? adId),
    attributes: {
      ...sourceAttributes,
      title: String(title),
      url: String(url),
      telephone: sourceAttributes.telephone ?? node.telephone ?? node.phone ?? node.phoneNumber ?? node.phone_number ?? "",
    },
  };
}

function collectDetailObjectsForAd(node, adId, adUrl, expectedTitle, out = [], seen = new Set(), depth = 0) {
  if (!node || typeof node !== "object" || seen.has(node) || depth > 16) return out;
  seen.add(node);

  if (Array.isArray(node)) {
    for (const item of node) collectDetailObjectsForAd(item, adId, adUrl, expectedTitle, out, seen, depth + 1);
    return out;
  }

  if ((adId && detailObjectMatchesAd(node, adId)) || (!adId && detailObjectLooksLikeListing(node))) {
    const adapted = adaptDetailObject(node, adId, adUrl, expectedTitle);
    if (adapted) out.push(adapted);
  }

  for (const value of Object.values(node)) {
    if (value && typeof value === "object") {
      collectDetailObjectsForAd(value, adId, adUrl, expectedTitle, out, seen, depth + 1);
    } else if (typeof value === "string" && value.length < 2_000_000) {
      const trimmed = value.trim();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          collectDetailObjectsForAd(JSON.parse(trimmed), adId, adUrl, expectedTitle, out, seen, depth + 1);
        } catch {
          // Arbitrary RSC strings are not necessarily standalone JSON.
        }
      }
    }
  }
  return out;
}

function readStructuredDetailScripts(html, adId, adUrl, expectedTitle) {
  const found = [];
  let scriptCount = 0;
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;

  while ((match = scriptRe.exec(String(html || "")))) {
    const attributes = match[1] || "";
    const body = match[2] || "";
    const isStructured = /__NEXT_DATA__/i.test(attributes) ||
      /application\/(?:ld\+)?json/i.test(attributes) ||
      /application\/json/i.test(attributes);
    if (!isStructured || !body.trim()) continue;

    try {
      const parsed = JSON.parse(body);
      scriptCount += 1;
      collectDetailObjectsForAd(parsed, adId, adUrl, expectedTitle, found);
    } catch {
      // Ignore malformed/streaming JSON blocks and continue with other sources.
    }
  }
  return { objects: found, scriptCount };
}

/**
 * Parse a public Sheypoor detail document using every structured representation
 * currently observed: Next Flight payload, __NEXT_DATA__, and JSON-LD.
 * A match is accepted only when the listing id or its canonical URL matches.
 */
export function parseSheypoorDetailHtml(html, { adUrl = "", expectedAdId, expectedTitle = "", fallbackListing = null } = {}) {
  const flightChunks = extractFlightChunks(String(html || ""));
  const payload = flightChunks.join("");
  let pathId = "";
  try {
    pathId = new URL(adUrl, WEB).pathname.match(/(?:^|[-/])(\d+)(?:\.html)?\/?$/)?.[1] || "";
  } catch {
    // expectedAdId is provided by the caller in the admin and CLI workflows.
  }
  const adId = String(expectedAdId || pathId || "");
  const flightObjects = extractListingObjects(payload);
  const flightStructuredObjects = [];
  for (const chunk of flightChunks) {
    try {
      collectDetailObjectsForAd(JSON.parse(chunk), adId, adUrl, expectedTitle, flightStructuredObjects);
    } catch {
      // Keep the text scanner below for non-JSON Flight chunks.
    }
  }
  const structured = readStructuredDetailScripts(html, adId, adUrl, expectedTitle);
  const candidatePool = [
    ...flightObjects.filter((object) => adId ? detailObjectMatchesAd(object, adId) : detailObjectLooksLikeListing(object)),
    ...flightStructuredObjects,
    ...structured.objects,
  ];
  // The same listing can be found by both the Flight scanner and the decoded
  // Flight/JSON walker. Deduplicate by its own ID before ambiguity checks.
  const uniqueCandidates = new Map();
  for (const candidate of candidatePool) {
    const candidateId = candidate?.id ?? candidate?.adId ?? candidate?.ad_id ??
      candidate?.attributes?.id ?? candidate?.attributes?.adId;
    const candidateUrl = candidate?.attributes?.url || candidate?.url || "";
    const key = candidateId != null
      ? `id:${String(candidateId)}`
      : candidateUrl ? `url:${String(candidateUrl)}` : "";
    if (!key || !uniqueCandidates.has(key)) {
      uniqueCandidates.set(key || `anonymous:${uniqueCandidates.size}`, candidate);
    }
  }
  const candidates = [...uniqueCandidates.values()];
  const main = adId
    ? candidates.find((object) => detailObjectMatchesAd(object, adId)) || null
    : candidates.length === 1 ? candidates[0] : null;

  // Never fall back to an arbitrary recommendation/listing on the same page:
  // doing so can attach another seller's phone to this ad.
  if (!main) {
    const hasIdText = Boolean(adId && String(html || "").includes(adId));
    return {
      status: "error",
      row: null,
      phones: [],
      images: [],
      error: adId
        ? `آگهی ${adId} در ساختار صفحه جزئیات شیپور پیدا نشد (Flight: ${flightChunks.length}، فهرست: ${flightObjects.length}، داده ساختاری: ${structured.scriptCount}، شناسه در HTML: ${hasIdText ? "بله" : "خیر"})`
        : "شناسه دقیق آگهی از نشانی صفحه قابل تشخیص نبود",
    };
  }

  const row = mergeDetailWithSearchCandidate(normalizeListing(main), fallbackListing || {});
  const phones = publicPhonesForListing(main);
  const images = bestImagesFromText(payload || String(html || ""), adId || row.code);

  return {
    status: "ok",
    row,
    phones,
    images,
  };
}

/**
 * Fetch a detail page — optionally with the operator's own Sheypoor session
 * cookie (relayed by the extension, in-memory only): Sheypoor renders the
 * FULL phone into the payload for logged-in visitors and a masked value for
 * anonymous ones. If the default HTTP stack receives a shell or an
 * incomplete RSC document, retry once with the same public URL through curl
 * (HTTP/1.1); never bypass 403/429 or authentication controls.
 */
export async function fetchSheypoorDetail(adUrl, { timeoutMs = 45000, expectedAdId, expectedTitle = "", fallbackListing = null, sheypoorCookie = "", curlFetcher = httpGetViaCurl } = {}) {
  const cookieOpt = sheypoorCookie ? { cookie: sheypoorCookie } : {};
  let res;
  try {
    res = await httpGet(adUrl, { timeoutMs, ...cookieOpt });
  } catch (e) {
    if (e instanceof BlockedError) throw e;
    return { status: "error", error: String(e.message || e) };
  }
  if (res.status === 404 || res.status === 410) return { status: "not_found" };
  if (res.status !== 200) throw new Error(`شیپور جزئیات ناموفق: HTTP ${res.status}`);

  const first = parseSheypoorDetailHtml(res.text(), { adUrl, expectedAdId, expectedTitle, fallbackListing });
  if (first.status === "ok") return first;

  let curlResponse = null;
  try {
    curlResponse = await curlFetcher(adUrl, { timeoutMs, ...cookieOpt });
  } catch (error) {
    // Keep the primary parser diagnostic; curl is a compatibility fallback.
  }
  if (curlResponse?.status === 403 || curlResponse?.status === 429) {
    throw new BlockedError(curlResponse.status, adUrl);
  }
  if (curlResponse?.status === 404 || curlResponse?.status === 410) {
    return { status: "not_found" };
  }
  if (curlResponse?.status === 200) {
    const second = parseSheypoorDetailHtml(curlResponse.text(), { adUrl, expectedAdId, expectedTitle, fallbackListing });
    if (second.status === "ok") return second;
    return {
      ...second,
      error: `${second.error}; تلاش جایگزین HTTP/1.1 نیز آگهی هدف را پیدا نکرد`,
    };
  }

  return first;
}
