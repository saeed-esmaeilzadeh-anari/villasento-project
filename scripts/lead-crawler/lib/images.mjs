/**
 * Image saver: downloads ad photos into a per-day folder,
 * named after each ad's unique code: {source}-{code}-{n}.{ext}
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { httpGetBinary } from './http.mjs';
import { extFromUrl, sanitizeForFile, sleep } from './util.mjs';

/**
 * @param {object} opts
 * @param {string[]} opts.urls       image urls for one ad
 * @param {string}   opts.source     'divar' | 'sheypoor'
 * @param {string}   opts.code       unique ad code (token / numeric id)
 * @param {string}   opts.dayDir     the day folder, e.g. data/leads/2026-12-26
 * @param {number}   opts.delayMs    delay between downloads
 * @param {number}   opts.maxPerAd   max images saved per ad
 * @param {function} [opts.fetcher]  injectable binary fetcher (tests)
 */
export async function saveAdImages({ urls, source, code, dayDir, delayMs = 500, maxPerAd = 12, fetcher }) {
  const dir = path.join(dayDir, 'images');
  await mkdir(dir, { recursive: true });
  const saved = [];
  const fetchBin = fetcher || httpGetBinary;
  const list = (urls || []).slice(0, maxPerAd);
  for (let i = 0; i < list.length; i++) {
    const url = list[i];
    const name = `${source}-${sanitizeForFile(code)}-${i + 1}${extFromUrl(url)}`;
    const target = path.join(dir, name);
    try {
      const buf = await fetchBin(url);
      if (!buf || buf.length < 2000) continue; // broken/placeholder image
      await writeFile(target, buf);
      saved.push(name);
    } catch {
      // a single failed image must never abort the crawl
    }
    if (delayMs > 0) await sleep(delayMs);
  }
  return saved;
}
