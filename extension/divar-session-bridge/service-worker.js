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
const hasAuthCookie = (value) => /(?:^|; )(?:token|sAccessToken|sFrontToken)=/.test(value);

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
    const manifest = data?.data || data?.result || data;
    return { ok: true, result: { runId: manifest?.id || null } };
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
      const cookie = await getDivarCookieHeader();
      return { ok: true, result: { enabled: true, sessionDetected: hasAuthCookie(cookie) } };
    }
    if (message.type === "CONNECT") {
      await chrome.storage.session.set({ enabled: true });
      const cookie = await getDivarCookieHeader();
      return { ok: true, result: { enabled: true, sessionDetected: hasAuthCookie(cookie) } };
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
