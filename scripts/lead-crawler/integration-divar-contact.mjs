#!/usr/bin/env node
/**
 * REAL integration test — Divar contact retrieval with the operator's own
 * logged-in browser session. This is the manual test the offline suites
 * cannot replace: it performs real HTTP calls against divar.ir for ONE ad
 * the operator is authorized to view in their own browser.
 *
 * Usage (run on your own machine, not on the production host):
 *   DIVAR_COOKIE='token=...; did=...; sAccessToken=...; sFrontToken=...; player_id=...' \
 *     node scripts/lead-crawler/integration-divar-contact.mjs <adCode> [--show-phone]
 *
 * Example ad codes are the ones visible in the Divar URL: divar.ir/v/<adCode>.
 *
 * Guarantees:
 *  - Uses ONLY your own session; no OTP/captcha/auth bypass.
 *  - Exactly one detail read + at most two contact requests (current contract,
 *    then the documented legacy fallback) — no retries after a restriction.
 *  - Never prints cookie/JWT values; phone numbers are masked unless
 *    --show-phone is passed explicitly.
 */
import { fetchDivarPost, fetchDivarPhones, inspectDivarSession } from './lib/divar.mjs';

const args = process.argv.slice(2);
const showPhone = args.includes('--show-phone');
const adCode = args.find((a) => !a.startsWith('--'));
const cookie = process.env.DIVAR_COOKIE || '';

if (!adCode) {
  console.error('Usage: DIVAR_COOKIE="..." node integration-divar-contact.mjs <adCode> [--show-phone]');
  console.error('مثال: DIVAR_COOKIE="token=...; did=..." node integration-divar-contact.mjs waIwDAHx');
  process.exit(2);
}
if (!cookie) {
  console.error('متغیر محیطی DIVAR_COOKIE تنظیم نشده است. کوکی نشست خودتان از divar.ir را بدهید (فقط در حافظه همین اجرا استفاده می‌شود).');
  process.exit(2);
}

const mask = (p) => (showPhone ? p : `${p.slice(0, 4)}****${p.slice(-4)} (masked — pass --show-phone to reveal)`);

console.log('--- 1) Session pre-flight (privacy-safe: names/expiry only) ---');
const session = inspectDivarSession(cookie);
console.log('cookie names present :', session.cookieNamesPresent.join(', '));
console.log('current session (token cookie)      :', session.hasCurrentSession ? 'YES' : 'no');
console.log('legacy session (sAccessToken)       :', session.hasLegacySession ? 'YES' : 'no');
console.log('did device cookie                   :', session.hasDid ? 'YES' : 'no');
console.log('session JWT expiry                  :', session.sessionExpiresAt ? `${session.sessionExpiresAt} (${session.sessionExpired ? 'EXPIRED' : `valid for ~${Math.round((session.sessionExpiresAt - Date.now() / 1000) / 60)} min`})` : 'unknown (not a JWT)');
if (!session.hasCurrentSession && !session.hasLegacySession) {
  console.error('نتیجه: نشست احراز هویت در کوکی نیست (token یا sAccessToken). ابتدا در مرورگر وارد divar.ir شوید.');
  process.exit(1);
}
if (session.sessionExpired) {
  console.error('نتیجه: نشست منقضی شده است (JWT exp گذشته). در مرورگر وارد حساب دیوار شوید و کوکی تازه بگیرید.');
  process.exit(1);
}

console.log(`\n--- 2) Ad detail: https://divar.ir/v/${adCode} ---`);
let post;
try {
  post = await fetchDivarPost(adCode, { timeoutMs: 30000 });
} catch (e) {
  console.error('نتیجه: خطای جزئیات:', e.message, e instanceof Error && e.name === 'BlockedError' ? '(دسترسی مسدود — HTTP 403/429)' : '');
  process.exit(1);
}
if (post.status !== 'ok') {
  console.error(`نتیجه: آگهی قابل خواندن نیست (status=${post.status}${post.error ? '، ' + post.error : ''}).`);
  process.exit(1);
}
console.log('title            :', post.title);
console.log('city / district  :', post.city, '/', post.district || '—');
console.log('contact action   :', post.hideContact ? 'HIDDEN (hide_contact_button)' : 'available');
console.log('contact uuid     :', post.contactUuid ? 'present (value not shown)' : 'MISSING');

console.log('\n--- 3) Contact retrieval (real contact_info_v2 request) ---');
const res = await fetchDivarPhones(adCode, post.contactUuid || '', cookie, { timeoutMs: 30000 });
console.log('classification   :', res.reason);
console.log('phones found     :', res.phones.length);
for (const p of res.phones) console.log('   phone         :', mask(p));
console.log('diagnostics      :', JSON.stringify(res.diagnostics, null, 2));

console.log('\n--- 4) Verdict ---');
if (res.reason === 'ok') {
  console.log('✅ REAL contact retrieval WORKS with your session. The fix is verified end-to-end.');
  process.exit(0);
}
const explanation = {
  login_required: 'Divar rejected the session (LOGIN_REQUIRED). Log in again in the browser and retry with a fresh cookie.',
  session_expired: 'The session JWT expired between copy and run. Copy a fresh cookie right before testing.',
  captcha_required: 'Divar answered with a HIP captcha challenge. Open divar.ir in the browser, solve it manually, then retry once.',
  rate_limited: 'Divar applied temporary rate limiting. Wait several minutes; do NOT retry repeatedly.',
  contact_not_available: 'Divar says this ad has no contact object (ad-level answer, session fine).',
  contact_restricted: 'Divar refused contact access for this account (403 with a typed body).',
  unknown_access_denied: 'Divar refused access with an empty 403 body (WAF/edge).',
  endpoint_contract_mismatch: 'The contact endpoint answered 404 without a type — session/contract may be outdated; re-copy cookies from a fresh page.',
  ad_unavailable: 'The ad (or its contact info) is no longer available (410).',
  no_contact: 'This ad has no contact button at all.',
  not_available: '200 response but no phone number could be extracted (possibly masked).',
};
console.log('❌', explanation[res.reason] || `Unexpected classification: ${res.reason}`);
process.exit(1);
