const CHANNEL = "VILASENTO_DIVAR_BRIDGE";
// The public site canonicalizes vilasento.ir → www.vilasento.ir.
// Calling the canonical host directly prevents a 301 redirect from changing
// the POST request into GET before it reaches the one-time intent endpoint.
const API = "https://www.vilasento.ir";
const ALLOWED_COOKIE_NAMES = new Set(["sAccessToken", "sFrontToken", "player_id"]);
const hasAuthCookie = (value) => /(?:^|; )(?:sAccessToken|sFrontToken)=/.test(value);

async function getDivarCookieHeader() {
  const cookies = await chrome.cookies.getAll({ domain: "divar.ir" });
  return cookies
    .filter((cookie) => ALLOWED_COOKIE_NAMES.has(cookie.name) && cookie.value && !/[\r\n;]/.test(cookie.value))
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

async function sendRun(intentId) {
  const { enabled } = await chrome.storage.session.get("enabled");
  if (!enabled) return { ok: false, error: "ابتدا اتصال افزونه را از پنل فعال کنید." };
  let cookie = await getDivarCookieHeader();
  if (!cookie || !/(?:^|; )sAccessToken=|(?:^|; )sFrontToken=/.test(cookie)) {
    cookie = "";
    return { ok: false, error: "نشست دیوار پیدا نشد؛ در همان مرورگر وارد حساب دیوار شوید." };
  }
  try {
    const response = await fetch(`${API}/api/admin/lead-crawler/extension/run`, {
      method: "POST", headers: { "Content-Type": "application/json" },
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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.channel !== CHANNEL) return false;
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
      return { ok: true, result: { enabled: true, sessionDetected: Boolean(cookie) } };
    }
    if (message.type === "DISCONNECT") {
      await chrome.storage.session.set({ enabled: false });
      return { ok: true, result: { enabled: false, sessionDetected: false } };
    }
    if (message.type === "RUN" && typeof message.intentId === "string") return sendRun(message.intentId);
    return { ok: false, error: "درخواست افزونه نامعتبر است." };
  })().then(sendResponse).catch(() => sendResponse({ ok: false, error: "خطای داخلی افزونه." }));
  return true;
});
