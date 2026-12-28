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
  };
}

async function sendRun(intentId, apiOrigin) {
  const { enabled } = await chrome.storage.session.get("enabled");
  if (!enabled) return { ok: false, error: "ابتدا اتصال افزونه را از پنل فعال کنید." };

  let cookie = await getDivarCookieHeader();
  if (!cookie || !/(?:^|; )(?:token|sAccessToken|sFrontToken)=/.test(cookie)) {
    cookie = "";
    return { ok: false, error: "نشست دیوار پیدا نشد؛ در همان مرورگر وارد حساب دیوار شوید." };
  }

  try {
    const response = await fetch(`${apiOrigin}/api/admin/lead-crawler/extension/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intentId, cookie })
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
      if (!enabled) return { ok: true, result: { enabled: false, sessionDetected: false } };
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
      return { ok: true, result: { enabled: false, sessionDetected: false } };
    }
    if (message.type === "RUN" && typeof message.intentId === "string") {
      return sendRun(message.intentId, apiOrigin);
    }
    return { ok: false, error: "درخواست افزونه نامعتبر است." };
  })().then(sendResponse).catch(() => sendResponse({ ok: false, error: "خطای داخلی افزونه." }));
  return true;
});
