/**
 * Offline fixture-driven tests — no network access needed.
 * Run:  node test-offline.mjs
 */
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseDivarSearchResponse, extractPreloadedState, parseDivarState } from './lib/divar.mjs';
import { extractFlightChunks, extractListingObjects, bestImagesFromText } from './lib/sheypoor.mjs';
import { writeLeadsXlsx } from './lib/excel.mjs';
import { saveAdImages } from './lib/images.mjs';
import { faToEnDigits, priceToNumber, extractPhones, tehranToday } from './lib/util.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(__dirname, 'fixtures');
const TMP = path.join(__dirname, 'data', 'test');

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  OK   ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${name}: ${e.message}`);
  }
}

rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

console.log('--- util ---');
check('faToEnDigits', () => {
  assert.equal(faToEnDigits('۱۲۳'), '123');
  assert.equal(faToEnDigits('۳۰۰,۰۰۰'), '300,000');
});
check('priceToNumber numeric', () => {
  assert.equal(priceToNumber('۳۰۰,۰۰۰,۰۰۰'), 300000000);
  assert.equal(priceToNumber('1.5 میلیارد'), 1500000000);
  assert.equal(priceToNumber('۱۲۰ میلیون'), 120000000);
});
check('extractPhones', () => {
  const p = extractPhones('تماس: ۰۹۱۱۴۳۸۳۵۶۱ یا 0911 438 3561');
  assert.deepEqual(p, ['09114383561']);
});
check('tehranToday format', () => {
  assert.match(tehranToday(), /^\d{4}-\d{2}-\d{2}$/);
});

console.log('--- divar ---');
const divarSearch = JSON.parse(readFileSync(path.join(FIX, 'divar-search.json'), 'utf8'));
check('divar search parse', () => {
  const res = parseDivarSearchResponse(divarSearch);
  assert.ok(res.rows.length >= 3, `rows=${res.rows.length}`);
  assert.equal(res.rows[0].token, 'waU8CRCA');
  assert.ok(res.rows.some((r) => /ویلا/.test(r.title) || r.title.length > 0));
  assert.equal(res.hasNextPage, true);
  assert.ok(res.lastPostDate);
});
check('divar search blocking view rejected', () => {
  assert.throws(
    () => parseDivarSearchResponse({ list_top_widgets: [{ widget_type: 'BLOCKING_VIEW', data: { state: 'ACTIVE' } }] })
  );
});

const divarStateRaw = readFileSync(path.join(FIX, 'divar-state.json'), 'utf8');
const syntheticHtml = `<html><body><script>
  window.__PRELOADED_STATE__ = ${divarStateRaw};window.__AFTER__ = 1;
</script></body></html>`;
check('divar preloaded state extraction', () => {
  const state = extractPreloadedState(syntheticHtml);
  assert.equal(state.currentPost.post.token, 'waas03kQ');
});
check('divar state parse (villa post)', () => {
  const state = JSON.parse(divarStateRaw);
  const lead = parseDivarState(state, []);
  assert.equal(lead.status, 'ok');
  assert.equal(lead.code, 'waas03kQ');
  assert.equal(lead.source, 'divar');
  assert.ok(lead.title.length > 5, lead.title);
  assert.equal(lead.city, 'زیباکنار');
  assert.ok(lead.postedAt.includes('انتشار آگهی'), lead.postedAt);
  assert.ok(lead.description.length > 10);
  assert.ok(lead.attributes.length >= 2, `attrs=${JSON.stringify(lead.attributes)}`);
  assert.ok(lead.images.length >= 1);
  assert.ok(lead.contactUuid, 'contactUUID present');
  assert.equal(lead.hideContact, false);
  assert.ok(lead.link.endsWith('/v/waas03kQ'));
});
check('divar price from JSON-LD', () => {
  const state = JSON.parse(divarStateRaw);
  const lead = parseDivarState(state, [{ '@type': 'Product', offers: { price: '470000000' } }]);
  assert.equal(lead.priceAmount, 470000000);
});
check('divar 404/410 states', () => {
  assert.equal(parseDivarState({ httpError: { is404: true } }).status, 'not_found');
  assert.equal(parseDivarState({ httpError: { is410: true } }).status, 'deleted');
});

console.log('--- sheypoor ---');
const listingFixture = JSON.parse(readFileSync(path.join(FIX, 'sheypoor-listing-chunk.json'), 'utf8'));
const searchHtml = listingFixture.chunks
  .map((c) => `<script>self.__next_f.push([1,${JSON.stringify(c)}])</script>`)
  .join('');
check('sheypoor flight chunk extraction', () => {
  const chunks = extractFlightChunks(searchHtml);
  assert.ok(chunks.length === listingFixture.chunks.length);
  assert.ok(chunks.join('').includes('460764027'));
});
check('sheypoor listing objects extraction', () => {
  const payload = extractFlightChunks(searchHtml).join('');
  const objs = extractListingObjects(payload);
  assert.ok(objs.length >= 1, `objs=${objs.length}`);
  const o = objs.find((x) => String(x.id) === '460764027');
  assert.ok(o, 'target listing 460764027 must be present');
  assert.equal(o.attributes.title, 'فروش ویلا 300 متر شیرگاه');
  assert.ok(o.attributes.url.includes('sheypoor.com'));
  assert.ok(o.fullAttributes.length >= 3);
  assert.ok(o.description.length > 10);
  assert.ok(o.attributes.timePassedLabel.length > 0);
});
const detailFixture = JSON.parse(readFileSync(path.join(FIX, 'sheypoor-detail-chunk.json'), 'utf8'));
const detailPayload = detailFixture.chunks.join('');
check('sheypoor full phone from detail payload', () => {
  assert.ok(detailPayload.includes('09114383561'), 'fixture must contain unmasked phone');
});
check('sheypoor best images selection', () => {
  const imgs = bestImagesFromText(detailPayload, '460764027');
  assert.ok(imgs.length >= 2, `imgs=${imgs.length}`);
  assert.ok(imgs.every((u) => u.includes('460764027')), 'all images belong to the ad id');
});

console.log('--- excel & images ---');
const asyncChecks = [];
asyncChecks.push(
  (async () => {
    const rows = [
      {
        source: 'divar',
        code: 'waas03kQ',
        title: 'ویلا زیباکنار',
        city: 'زیباکنار',
        district: '',
        category: 'villa',
        postedAt: 'انتشار آگهی: ۱۹ آذر ۱۴۰۵',
        priceText: '۴۷۰,۰۰۰,۰۰۰',
        priceAmount: 470000000,
        attributes: [{ k: 'متراژ', v: '۳۰۰' }],
        description: 'توضیح تست',
        phones: ['09114383561'],
        phoneStatus: 'ok',
        link: 'https://divar.ir/v/waas03kQ',
        imageFiles: ['divar-waas03kQ-1.webp'],
      },
      {
        source: 'sheypoor',
        code: '460764027',
        title: 'فروش ویلا 300 متر شیرگاه',
        city: '',
        location: 'شیرگاه، آهنگرکلا',
        categoryName: 'خرید و فروش ویلا',
        postedAt: 'ساعاتی پیش',
        priceText: 'توافقی',
        priceAmount: null,
        attributes: [{ k: 'متراژ', v: '300' }],
        description: 'توضیح',
        phones: [],
        phoneStatus: 'masked',
        link: 'https://www.sheypoor.com/v/x-460764027.html',
        imageFiles: [],
      },
    ];
    const out = path.join(TMP, 'leads-sample.xlsx');
    await writeLeadsXlsx(out, rows);
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(out);
    const ws = wb.getWorksheet('آگهی‌ها');
    assert.ok(ws, 'sheet exists');
    assert.equal(ws.rowCount, 3, `rowCount=${ws.rowCount}`);
    assert.equal(ws.views[0].rightToLeft, true);
    assert.equal(ws.getRow(2).getCell(12).value, '09114383561'); // شماره تماس
    assert.equal(ws.getRow(3).getCell(5).value, 'شیرگاه، آهنگرکلا'); // محله/منطقه
    console.log('  OK   excel write + reload');
    passed++;
  })().catch((e) => {
    console.log('  FAIL excel write + reload:', e.message);
    failed++;
  })
);

asyncChecks.push(
  (async () => {
    const saved = await saveAdImages({
      urls: ['https://cdn.example/x.webp', 'https://cdn.example/y.jpg'],
      source: 'divar',
      code: 'ABC123',
      dayDir: TMP,
      delayMs: 0,
      fetcher: async () => Buffer.alloc(5000, 1),
    });
    assert.deepEqual(saved, ['divar-ABC123-1.webp', 'divar-ABC123-2.jpg']);
    const saved2 = await saveAdImages({
      urls: ['https://cdn.example/z.webp'],
      source: 'sheypoor',
      code: '460764027',
      dayDir: TMP,
      delayMs: 0,
      fetcher: async () => Buffer.alloc(10), // too small -> skipped
    });
    assert.deepEqual(saved2, []);
    console.log('  OK   image saver naming + guards');
    passed++;
  })().catch((e) => {
    console.log('  FAIL image saver:', e.message);
    failed++;
  })
);

await Promise.all(asyncChecks);

console.log('------------------------------------------------------------');
console.log(`نتیجه: ${passed} موفق، ${failed} ناموفق`);
process.exit(failed ? 1 : 0);
