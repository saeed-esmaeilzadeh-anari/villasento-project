/**
 * Minimal HTTP layer with browser-like headers, timeouts, retries and backoff.
 * Deliberately has no captcha / auth bypass: when a site blocks us we stop and report.
 */
export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export class BlockedError extends Error {
  constructor(status, url) {
    super(`دسترسی مسدود شد (HTTP ${status}) از ${url}`);
    this.name = 'BlockedError';
    this.status = status;
    this.url = url;
  }
}

export class NotFoundError extends Error {
  constructor(url) {
    super(`یافت نشد (HTTP 404): ${url}`);
    this.name = 'NotFoundError';
    this.url = url;
  }
}

function baseHeaders(extra = {}) {
  return {
    'User-Agent': UA,
    'Accept-Language': 'fa,en;q=0.8',
    ...extra,
  };
}

/**
 * GET a URL. Returns { status, headers, buffer, text(), json() }.
 * - 403/429  -> BlockedError (stop politely; do not hammer the site)
 * - 404/410  -> returned as-is (caller decides what it means)
 * - 5xx / network errors -> retried with linear backoff
 */
export async function httpGet(url, opts = {}) {
  const { headers = {}, timeoutMs = 30000, retries = 2, backoffMs = 1200, cookie } = opts;
  const h = baseHeaders({ Accept: 'text/html,application/json;q=0.9,*/*;q=0.8', ...headers });
  if (cookie) h['Cookie'] = cookie;

  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, backoffMs * attempt));
    let res;
    try {
      res = await fetch(url, { headers: h, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      lastErr = e;
      continue;
    }
    if (res.status === 403 || res.status === 429) throw new BlockedError(res.status, url);
    const buffer = Buffer.from(await res.arrayBuffer());
    return {
      status: res.status,
      headers: Object.fromEntries(res.headers.entries()),
      buffer,
      text: () => buffer.toString('utf8'),
      json: () => JSON.parse(buffer.toString('utf8')),
    };
  }
  throw lastErr || new Error(`درخواست ناموفق: ${url}`);
}

/** POST JSON body, same retry semantics. */
export async function httpPostJson(url, body, opts = {}) {
  const { headers = {}, timeoutMs = 30000, retries = 2, backoffMs = 1200, cookie } = opts;
  const h = baseHeaders({
    'Content-Type': 'application/json',
    Origin: 'https://divar.ir',
    Referer: 'https://divar.ir/',
    ...headers,
  });
  if (cookie) h['Cookie'] = cookie;

  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, backoffMs * attempt));
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: h,
        body: JSON.stringify(body),
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      lastErr = e;
      continue;
    }
    if (res.status === 429) throw new BlockedError(res.status, url);
    const buffer = Buffer.from(await res.arrayBuffer());
    return {
      status: res.status,
      headers: Object.fromEntries(res.headers.entries()),
      buffer,
      text: () => buffer.toString('utf8'),
      json: () => JSON.parse(buffer.toString('utf8')),
    };
  }
  throw lastErr || new Error(`درخواست ناموفق: ${url}`);
}

/** Download binary (image). Returns Buffer or null on 404. */
export async function httpGetBinary(url, opts = {}) {
  const res = await httpGet(url, { ...opts, headers: { Accept: 'image/*,*/*;q=0.8', ...(opts.headers || {}) } });
  if (res.status === 404 || res.status === 410) return null;
  if (res.status >= 400) throw new BlockedError(res.status, url);
  return res.buffer;
}

/**
 * GET via the system curl binary.
 *
 * Why: some sites (divar.ir detail pages) fingerprint the HTTP client (TLS/HTTP2)
 * and serve degraded pages to non-browser stacks. curl with --http1.1 receives the
 * full page where undici/node-fetch gets a stripped shell. API endpoints are not
 * affected. Falls back gracefully when curl is not installed.
 */
export async function httpGetViaCurl(url, opts = {}) {
  const { headers = {}, timeoutMs = 30000, cookie } = opts;
  const args = [
    '-sS', '--http1.1', '-L', '--max-time', String(Math.ceil(timeoutMs / 1000)),
    '--compressed', '-o', '-',
    '-w', '\n---CURLMETA---%{http_code}',
  ];
  const h = baseHeaders(headers);
  for (const [k, v] of Object.entries(h)) args.push('-H', `${k}: ${v}`);
  if (cookie) args.push('-H', `Cookie: ${cookie}`);
  args.push(url);

  let stdout;
  try {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    stdout = await promisify(execFile)('curl', args, {
      maxBuffer: 64 * 1024 * 1024,
      timeout: timeoutMs + 5000,
      encoding: 'buffer',
    });
    stdout = stdout.stdout ? stdout.stdout.toString('utf8') : String(stdout);
  } catch (e) {
    if (e?.code === 'ENOENT') return null; // curl not installed → caller falls back
    // curl exits non-zero on --max-time etc.; try to salvage partial output
    stdout = String(e.stdout || '');
    const metaIdx = stdout.lastIndexOf('---CURLMETA---');
    if (metaIdx < 0) throw new Error(`curl ناموفق: ${e.message?.slice(0, 120)}`);
  }

  const metaIdx = stdout.lastIndexOf('---CURLMETA---');
  const status = Number(stdout.slice(metaIdx + '---CURLMETA---'.length).trim()) || 0;
  const body = stdout.slice(0, metaIdx).replace(/\r\n/g, '\n');
  return { status, buffer: Buffer.from(body, 'utf8'), text: () => body };
}
