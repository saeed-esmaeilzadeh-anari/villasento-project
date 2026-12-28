#!/usr/bin/env node
/**
 * VillaSento Lead Crawler — Divar + Sheypoor
 * ------------------------------------------
 * شهر و دسته‌بندی را می‌گیرد، آگهی‌ها را می‌خواند و خروجی اکسل + عکس‌ها را
 * در پوشه‌ی همان روز ذخیره می‌کند.
 *
 * نمونه:
 *   node index.mjs --source both --city chalus --category villa --max 60
 *   node index.mjs --source divar --city chalus --category villa --divar-cookie "..."
 *   node index.mjs --source sheypoor --city mazandaran --category villa --max 30
 *
 * خروجی‌ها:  data/leads/<YYYY-MM-DD>/  (Excel + images/)
 */
import { parseArgs } from 'node:util';
import { mkdirSync, appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { searchDivarPosts, fetchDivarPost, fetchDivarPhones, resolveDivarCity } from './lib/divar.mjs';
import { searchSheypoor, fetchSheypoorDetail } from './lib/sheypoor.mjs';
import { writeLeadsXlsx } from './lib/excel.mjs';
import { saveAdImages } from './lib/images.mjs';
import { sleep, tehranToday, tehranStamp } from './lib/util.mjs';
import { BlockedError } from './lib/http.mjs';

const DIVAR_CATEGORY_EXAMPLES = [
  'real-estate', 'villa', 'apartment-sell', 'apartment-rent', 'land',
  'commercial-sell', 'commercial-rent', 'industry-agriculture-business-sell',
];
const SHEYPOOR_CATEGORY_ALIASES = {
  villa: 'villa-for-sale',
  'apartment-sell': 'houses-apartments-for-sale',
  'apartment-rent': 'house-apartment-for-rent',
  'real-estate': 'real-estate',
};

function printHelp() {
  console.log(`VillaSento Lead Crawler — خزنده آگهی دیوار و شیپور

استفاده:
  node index.mjs --city <شهر> --category <دسته> [گزینه‌ها]

گزینه‌ها:
  --source            divar | sheypoor | both        (پیش‌فرض: both)
  --city              اسلاگ یا نام فارسی شهر، مثل chalus یا چالوس
  --category          نام دسته، مثل villa | apartment-sell | apartment-rent | real-estate
  --max               حداکثر تعداد آگهی از هر منبع (پیش‌فرض: 60)
  --pages             حداکثر صفحات جستجو برای هر منبع (پیش‌فرض: 8)
  --delay-ms          تأخیر بین درخواست‌ها (پیش‌فرض: 1200)
  --out               پوشه خروجی (پیش‌فرض: data/leads)
  --no-images         بدون دانلود عکس‌ها
  --divar-city        override اسلاگ شهر دیوار
  --divar-city-id     override شناسه عددی شهر دیوار
  --divar-category    override اسلاگ دسته دیوار
  --sheypoor-city     override مسیر شهر شیپور (مثل babolsar/khazarshahr)
  --sheypoor-category override اسلاگ دسته شیپور
  --divar-cookie      کوکی نشست خودتان از divar.ir (اختیاری؛ فقط برای شماره تماس)
  --list-cities       جستجوی شهر:  --list-cities chalus
  --timeout-ms        timeout هر درخواست (پیش‌فرض: 30000)

دسته‌های دیوار معتبر، نمونه: ${DIVAR_CATEGORY_EXAMPLES.join(', ')}
دسته شیپور خودکار ترجمه می‌شود: villa → villa-for-sale و ...
`);
}

const args = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: 'boolean', default: false },
    source: { type: 'string', default: 'both' },
    city: { type: 'string' },
    category: { type: 'string' },
    max: { type: 'string', default: '60' },
    pages: { type: 'string', default: '8' },
    'delay-ms': { type: 'string', default: '1200' },
    out: { type: 'string', default: 'data/leads' },
    'no-images': { type: 'boolean', default: false },
    'divar-city': { type: 'string' },
    'divar-city-id': { type: 'string' },
    'divar-category': { type: 'string' },
    'sheypoor-city': { type: 'string' },
    'sheypoor-category': { type: 'string' },
    'divar-cookie': { type: 'string' },
    'list-cities': { type: 'string' },
    'timeout-ms': { type: 'string', default: '30000' },
  },
});

const num = (v, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : dflt;
};
const delayMs = Math.max(400, num(args.values['delay-ms'], 1200));
const maxItems = num(args.values.max, 60);
const maxPages = num(args.values.pages, 8);
const timeoutMs = num(args.values['timeout-ms'], 30000);

if (args.values.help) {
  printHelp();
  process.exit(0);
}

if (args.values['list-cities']) {
  const c = await resolveDivarCity(args.values['list-cities']);
  if (c) console.log(`divar: id=${c.id}  slug=${c.slug}  name=${c.name}`);
  else console.log('شهری با این نام/اسلاگ پیدا نشد. مثال: chalus , sari , tehran , mazandaran');
  process.exit(0);
}

const source = args.values.source;
const city = args.values.city;
const category = args.values.category;
if (!['divar', 'sheypoor', 'both'].includes(source)) fail('--source باید divar | sheypoor | both باشد');
if (!city) fail('--city الزامی است (مثال: chalus)');
if (!category) fail('--category الزامی است (مثال: villa)');

function fail(msg) {
  console.error('خطا:', msg);
  process.exit(1);
}

const withImages = !args.values['no-images'];
const divarCookie = args.values['divar-cookie'] || process.env.DIVAR_COOKIE || '';

console.log('------------------------------------------------------------');
console.log('VillaSento Lead Crawler — منابع:', source, '| شهر:', city, '| دسته:', category);
console.log('توجه: نرخ درخواست‌ها محدود شده است. رعایت شرایط استفاده سایت‌ها و');
console.log('احترام به داده‌های شخصی آگهی‌دهندگان بر عهده کاربر است.');
console.log('شماره تماس دیوار تنها با کوکی حساب خودتان و در صورت نیاز به کپچا،');
console.log('هیچ مکانیزم دورزدنی وجود ندارد و آگهی بدون شماره ثبت می‌شود.');
console.log('------------------------------------------------------------');

const dayDir = path.join(args.values.out, tehranToday());
mkdirSync(dayDir, { recursive: true });
const jsonlPath = path.join(dayDir, `items-${tehranStamp()}.jsonl`);

function logJsonl(row) {
  try {
    appendFileSync(jsonlPath, JSON.stringify(row) + '\n');
  } catch {
    /* logging must never abort the crawl */
  }
}

/** resolve shared city/category into per-source values */
async function resolveTargets() {
  const t = {};
  if (source === 'divar' || source === 'both') {
    const divarCat = args.values['divar-category'] || category;
    if (args.values['divar-city-id']) {
      t.divarCityIds = [args.values['divar-city-id']];
      t.divarCityLabel = `id:${args.values['divar-city-id']}`;
    } else {
      const q = args.values['divar-city'] || city;
      const c = await resolveDivarCity(q);
      if (!c) {
        fail(`شهر دیوار «${q}» پیدا نشد. با --list-cities جستجو کنید یا اسلاگ انگلیسی بدهید (مثل chalus).`);
      }
      t.divarCityIds = [c.id];
      t.divarCityLabel = `${c.name} (${c.slug}, id=${c.id})`;
    }
    t.divarCategory = divarCat;
  }
  if (source === 'sheypoor' || source === 'both') {
    t.sheypoorCityPath = args.values['sheypoor-city'] || city;
    t.sheypoorCategory = args.values['sheypoor-category'] || SHEYPOOR_CATEGORY_ALIASES[category] || category;
  }
  return t;
}

async function collectDivar(t) {
  console.log(`[divar] شهر: ${t.divarCityLabel} | دسته: ${t.divarCategory}`);
  const rows = [];
  const seen = new Set();
  let lastPostDate = null;
  let blocked = false;

  for (let page = 1; page <= maxPages; page++) {
    let pageRes;
    try {
      pageRes = await searchDivarPosts({
        cityIds: t.divarCityIds,
        category: t.divarCategory,
        lastPostDate,
        timeoutMs,
      });
    } catch (e) {
      if (e instanceof BlockedError) {
        console.log('[divar] دسترسی مسدود شد — توقف جستجوی دیوار. کمی بعد دوباره تلاش کنید.');
        blocked = true;
        break;
      }
      console.log(`[divar] خطای جستجو صفحه ${page}:`, e.message);
      break;
    }
    console.log(`[divar] صفحه ${page}: ${pageRes.rows.length} آگهی`);
    for (const r of pageRes.rows) {
      if (seen.has(r.token)) continue;
      seen.add(r.token);
      if (rows.length >= maxItems) break;
      rows.push(r);
    }
    if (rows.length >= maxItems || !pageRes.hasNextPage || !pageRes.lastPostDate) break;
    lastPostDate = pageRes.lastPostDate;
    await sleep(delayMs);
  }

  const leads = [];
  let i = 0;
  for (const cand of rows) {
    i++;
    await sleep(delayMs);
    let post;
    try {
      post = await fetchDivarPost(cand.token, { timeoutMs });
    } catch (e) {
      console.log(`  [${i}/${rows.length}] ${cand.token} خطای جزئیات: ${e.message}`);
      continue;
    }
    if (post.status !== 'ok') {
      console.log(`  [${i}/${rows.length}] ${cand.token} صرف‌نظر شد (${post.status})`);
      continue;
    }
    if (!post.code || !post.title) {
      // e.g. aggregated/multi-unit project pages with a different payload shape
      console.log(`  [${i}/${rows.length}] ${cand.token} صرف‌نظر شد (صفحه تجمیعی/ناقص)`);
      continue;
    }
    let phones = [];
    let phoneStatus = 'not_available';
    if (post.hideContact) phoneStatus = 'no_contact';
    else if (!post.contactUuid) phoneStatus = 'no_contact';
    else if (!divarCookie) phoneStatus = 'login_required';
    else {
      try {
        const cRes = await fetchDivarPhones(post.token, post.contactUuid, divarCookie, { timeoutMs });
        phones = cRes.phones;
        phoneStatus = cRes.reason;
        await sleep(delayMs);
      } catch (e) {
        phoneStatus = 'error';
        console.log(`  ${post.token} خطای تماس: ${e.message}`);
      }
    }

    let imageFiles = [];
    if (withImages && post.images?.length) {
      imageFiles = await saveAdImages({
        urls: post.images,
        source: 'divar',
        code: post.code,
        dayDir,
        delayMs: Math.min(400, delayMs),
      });
    }

    const lead = {
      source: 'divar',
      code: post.code,
      title: post.title,
      city: post.city,
      district: post.district || cand.district,
      category: post.category,
      postedAt: post.postedAt,
      priceText: post.priceText || cand.priceText,
      priceAmount: post.priceAmount,
      description: post.description,
      attributes: post.attributes,
      phones,
      phoneStatus,
      link: post.link,
      images: post.images,
      imageFiles,
    };
    leads.push(lead);
    logJsonl(lead);
    console.log(
      `  [${i}/${rows.length}] ${post.code} «${post.title.slice(0, 38)}» تلفن:${phones[0] || phoneStatusFaShort(phoneStatus)} عکس:${imageFiles.length}`
    );
  }
  return { leads, blocked };
}

function phoneStatusFaShort(s) {
  const m = {
    login_required: 'نیاز-ورود',
    session_expired: 'نشست-منقضی',
    no_contact: 'بدون-تماس',
    not_available: 'ناموجود',
    contact_not_available: 'ناموجود',
    contact_not_found: 'تماس-یافت-نشد',
    captcha_required: 'کپچا',
    rate_limited: 'محدودیت-موقت',
    contact_restricted: 'رد-دسترسی',
    unknown_access_denied: 'رد-نامشخص',
    endpoint_contract_mismatch: 'ناسازگاری-قرارداد',
    ad_unavailable: 'آگهی-ناموجود',
    ok: 'اوکی',
    masked: 'مخفی',
  };
  return m[s] || s;
}

async function collectSheypoor(t) {
  console.log(`[sheypoor] شهر: ${t.sheypoorCityPath} | دسته: ${t.sheypoorCategory}`);
  const rows = [];
  const seen = new Set();
  let blocked = false;

  for (let page = 1; page <= maxPages; page++) {
    let pageRes;
    try {
      pageRes = await searchSheypoor({
        cityPath: t.sheypoorCityPath,
        category: t.sheypoorCategory,
        page,
        timeoutMs,
      });
    } catch (e) {
      if (e instanceof BlockedError) {
        console.log('[sheypoor] دسترسی مسدود شد — توقف جستجوی شیپور.');
        blocked = true;
        break;
      }
      console.log(`[sheypoor] خطای جستجو صفحه ${page}:`, e.message);
      break;
    }
    if (pageRes.notFound) {
      console.log(`[sheypoor] صفحه ${page}: 404 — ترکیب شهر/دسته معتبر نیست (--sheypoor-city / --sheypoor-category را بررسی کنید)`);
      break;
    }
    const fresh = pageRes.rows.filter((r) => !seen.has(r.code));
    fresh.forEach((r) => seen.add(r.code));
    console.log(`[sheypoor] صفحه ${page}: ${pageRes.rows.length} آگهی (${fresh.length} جدید)`);
    for (const r of fresh) {
      if (rows.length >= maxItems) break;
      rows.push(r);
    }
    if (rows.length >= maxItems || fresh.length === 0) break;
    await sleep(delayMs);
  }

  const leads = [];
  let i = 0;
  for (const cand of rows) {
    i++;
    await sleep(delayMs);
    let detail;
    try {
      detail = await fetchSheypoorDetail(cand.link, { timeoutMs, expectedAdId: cand.code });
    } catch (e) {
      console.log(`  [${i}/${rows.length}] ${cand.code} خطای جزئیات: ${e.message}`);
      continue;
    }
    if (detail.status === 'not_found') {
      console.log(`  [${i}/${rows.length}] ${cand.code} حذف شده (404)`);
      continue;
    }
    const detailParsed = detail.status === 'ok' && Boolean(detail.row);
    if (!detailParsed) {
      console.log(`  [${i}/${rows.length}] ${cand.code} جزئیات قابل تحلیل نبود: ${detail.error || detail.status || 'پاسخ نامعتبر'}`);
    }
    const row = detail.row || cand;

    let phones = [];
    let phoneStatus = 'not_available';
    if (detail.phones?.length) {
      phones = detail.phones;
      phoneStatus = 'ok';
    } else if (!detailParsed) {
      phoneStatus = 'detail_error';
    } else if (row.phoneMasked && /[*xX•]/.test(String(row.phoneMasked))) {
      phoneStatus = 'masked';
    }

    let imageFiles = [];
    if (withImages && detail.images?.length) {
      imageFiles = await saveAdImages({
        urls: detail.images,
        source: 'sheypoor',
        code: row.code,
        dayDir,
        delayMs: Math.min(400, delayMs),
      });
    }

    const lead = {
      ...row,
      phones,
      phoneStatus,
      imageFiles,
      images: detail.images || [],
    };
    leads.push(lead);
    logJsonl(lead);
    console.log(
      `  [${i}/${rows.length}] ${row.code} «${row.title.slice(0, 38)}» تلفن:${phones[0] || phoneStatusFaShort(phoneStatus)} عکس:${imageFiles.length}`
    );
  }
  return { leads, blocked };
}

// ---------------------------------------------------------------- main
const targets = await resolveTargets();
const allRows = [];
const summary = { divar: { ok: 0, blocked: false }, sheypoor: { ok: 0, blocked: false } };

if (source === 'divar' || source === 'both') {
  const { leads, blocked } = await collectDivar(targets);
  allRows.push(...leads);
  summary.divar.ok = leads.length;
  summary.divar.blocked = blocked;
}
if (source === 'sheypoor' || source === 'both') {
  const { leads, blocked } = await collectSheypoor(targets);
  allRows.push(...leads);
  summary.sheypoor.ok = leads.length;
  summary.sheypoor.blocked = blocked;
}

if (!allRows.length) {
  console.log('هیچ آگهی جمع‌آوری نشد.');
  process.exit(2);
}

const xlsxName = `leads-${source}-${args.values['divar-city'] || city}-${category}-${tehranStamp()}.xlsx`;
const xlsxPath = path.join(dayDir, xlsxName);
await writeLeadsXlsx(xlsxPath, allRows);

const phonesOk = allRows.filter((r) => r.phones?.length).length;
const imgsTotal = allRows.reduce((n, r) => n + (r.imageFiles?.length || 0), 0);
console.log('------------------------------------------------------------');
console.log(`خلاصه: دیوار=${summary.divar.ok}${summary.divar.blocked ? ' (متوقف)' : ''} | شیپور=${summary.sheypoor.ok}${summary.sheypoor.blocked ? ' (متوقف)' : ''}`);
console.log(`مجموع آگهی: ${allRows.length} | شماره تماس دریافت‌شده: ${phonesOk} | عکس ذخیره‌شده: ${imgsTotal}`);
console.log(`اکسل: ${xlsxPath}`);
console.log(`عکس‌ها: ${path.join(dayDir, 'images')}`);
console.log(`لاگ خام: ${jsonlPath}`);
if (!divarCookie && (source === 'divar' || source === 'both')) {
  console.log('نکته: برای شماره تماس دیوار، --divar-cookie با کوکی نشست خودتان بدهید (نیاز به لاگین است).');
}
