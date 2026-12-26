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
 * All fields the user asked for (title, post time, default category specs,
 * description, link, price, phone) come out of these objects.
 */
import { httpGet, BlockedError } from './http.mjs';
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
      stack.pop();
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
    phoneMasked: a.telephone || '',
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

/** Detail page: contains the UNMASKED phone (when the seller exposes it) and all image variants. */
export async function fetchSheypoorDetail(adUrl, { timeoutMs = 45000 } = {}) {
  let res;
  try {
    res = await httpGet(adUrl, { timeoutMs });
  } catch (e) {
    if (e instanceof BlockedError) throw e;
    return { status: 'error', error: String(e.message || e) };
  }
  if (res.status === 404 || res.status === 410) return { status: 'not_found' };
  if (res.status !== 200) throw new Error(`شیپور جزئیات ناموفق: HTTP ${res.status}`);

  const payload = extractFlightChunks(res.text()).join('');
  const objs = extractListingObjects(payload);
  const adIdGuess = (adUrl.match(/-(\d+)(?:\.html)?\/?$/) || [])[1] || '';
  const main =
    objs.find((o) => String(o.id) === adIdGuess) ||
    objs.find((o) => o.attributes?.telephone) ||
    objs[0];
  const row = main ? normalizeListing(main) : null;
  const adId = row?.code || adIdGuess;

  // phone: prefer the structured (unmasked) value from the detail object, then
  // targeted regions (agency "consultant" objects / telephone fields), then the
  // whole payload (a detail page belongs to a single ad). Masked 09xxXXXxxxx
  // numbers never match the phone regex, so only real digits are collected.
  let phones = [];
  const tel = main?.attributes?.telephone || '';
  if (tel && !/X/i.test(tel)) phones = extractPhones(tel);
  if (!phones.length) {
    const raw = String(payload);
    const regions = [];
    let ci = raw.indexOf('consultant');
    while (ci >= 0 && regions.length < 6) {
      regions.push(raw.slice(ci, ci + 700));
      ci = raw.indexOf('consultant', ci + 700);
    }
    let ti = raw.indexOf('telephone');
    while (ti >= 0 && regions.length < 12) {
      regions.push(raw.slice(Math.max(0, ti - 40), ti + 300));
      ti = raw.indexOf('telephone', ti + 300);
    }
    for (const r of regions) {
      const found = extractPhones(r);
      if (found.length) {
        phones = found;
        break;
      }
    }
    if (!phones.length) phones = extractPhones(raw.slice(0, 400000));
  }

  const images = bestImagesFromText(payload, adId);

  return {
    status: row ? 'ok' : 'error',
    row,
    phones,
    images,
    error: row ? undefined : 'ساختار صفحه جزئیات شیپور تغییر کرده است',
  };
}
