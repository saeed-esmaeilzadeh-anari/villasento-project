import { badRequest } from "../http";
import { getPaymentGatewayConfigPrivate, isSandboxRuntimeAllowed, type PaymentEnvironment } from "./payment-gateway-settings";

export type ZarinPalMode = PaymentEnvironment;
export type ZarinPalVerification = { ok: boolean; code: number; message: string; refId: string | null; cardMask: string | null };

async function config(modeOverride?: ZarinPalMode) {
  const saved = await getPaymentGatewayConfigPrivate();
  const mode = modeOverride ?? saved.mode;
  if (mode !== "sandbox" && mode !== "production") throw new Error("ZarinPal environment is invalid");
  if (mode === "sandbox" && !isSandboxRuntimeAllowed(saved.callbackBaseUrl)) {
    throw new Error("Sandbox فقط در توسعه محلی یا Staging مجاز است؛ محیط Production اصلی نمی‌تواند Sandbox را فعال کند");
  }
  const merchantId = mode === "sandbox" ? saved.sandboxMerchantId.trim() : saved.productionMerchantId.trim();
  if (!merchantId) throw new Error(mode === "sandbox" ? "ZARINPAL_SANDBOX_MERCHANT_ID is not configured" : "ZARINPAL_MERCHANT_ID is not configured");
  const apiBase = (saved.apiBaseUrl.trim() || process.env.ZARINPAL_API_BASE_URL?.trim() ||
    (mode === "sandbox" ? "https://sandbox.zarinpal.com/pg/v4/payment" : "https://payment.zarinpal.com/pg/v4/payment")).replace(/\/+$/, "");
  const paymentBase = (saved.paymentBaseUrl.trim() || process.env.ZARINPAL_PAYMENT_BASE_URL?.trim() ||
    (mode === "sandbox" ? "https://sandbox.zarinpal.com/pg/StartPay" : "https://www.zarinpal.com/pg/StartPay")).replace(/\/+$/, "");
  return { merchantId, apiBase, paymentBase, mode, timeoutSeconds: saved.timeoutSeconds, callbackBaseUrl: saved.callbackBaseUrl };
}

export async function getZarinPalMode(): Promise<ZarinPalMode> {
  const saved = await getPaymentGatewayConfigPrivate();
  if (!saved.enabled) throw new Error("درگاه زرین‌پال توسط مدیر غیرفعال شده است");
  if (saved.mode === "sandbox" && !isSandboxRuntimeAllowed(saved.callbackBaseUrl)) throw new Error("Sandbox در این محیط مجاز نیست؛ محیط Staging مستقل را تنظیم کنید");
  return saved.mode;
}

export async function getZarinPalPaymentUrl(authority: string, mode?: ZarinPalMode) {
  if (!authority || authority.length > 128) throw badRequest("شناسه درگاه نامعتبر است");
  const { paymentBase } = await config(mode);
  return paymentBase + "/" + encodeURIComponent(authority);
}

async function postJson(url: string, body: Record<string, unknown>, timeoutSeconds = 15) {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutSeconds * 1000), cache: "no-store",
    });
  } catch {
    throw new Error("ارتباط با سرویس زرین‌پال برقرار نشد؛ وضعیت تراکنش را پیش از تلاش مجدد بررسی کنید");
  }
  const payload = await response.json().catch(() => null) as {
    data?: Record<string, unknown>;
    errors?: { code?: number | string; message?: string };
  } | null;
  if (!response.ok || !payload) throw new Error("پاسخ نامعتبر از سرویس زرین‌پال دریافت شد");
  if (!payload.data && payload.errors) {
    return { data: { code: Number(payload.errors.code), message: payload.errors.message ?? "خطای درگاه زرین‌پال" } };
  }
  return payload;
}

export async function requestZarinPalPayment(input: {
  amountToman: number; callbackUrl: string; description: string; mobile?: string; email?: string | null; mode?: ZarinPalMode;
}) {
  if (!Number.isSafeInteger(input.amountToman) || input.amountToman <= 0) throw badRequest("مبلغ پرداخت نامعتبر است");
  const cfg = await config(input.mode);
  if (!(await getPaymentGatewayConfigPrivate()).enabled) throw new Error("درگاه زرین‌پال توسط مدیر غیرفعال شده است");
  const payload = await postJson(cfg.apiBase + "/request.json", {
    merchant_id: cfg.merchantId, amount: input.amountToman, currency: "IRT",
    callback_url: input.callbackUrl, description: input.description.slice(0, 500),
    ...((input.mobile || input.email) ? { metadata: {
      ...(input.mobile ? { mobile: input.mobile } : {}),
      ...(input.email ? { email: input.email } : {}),
    }} : {}),
  }, cfg.timeoutSeconds);
  const data = payload.data ?? {};
  const code = Number(data.code);
  const authority = typeof data.authority === "string" ? data.authority : "";
  if (code !== 100 || !authority) {
    const message = typeof data.message === "string" ? data.message : "درخواست پرداخت توسط زرین‌پال پذیرفته نشد";
    throw new Error("ZarinPal request failed (code " + (Number.isFinite(code) ? code : "unknown") + "): " + message);
  }
  return { authority, redirectUrl: cfg.paymentBase + "/" + encodeURIComponent(authority), providerCode: code, mode: cfg.mode };
}

export async function verifyZarinPalPayment(authority: string, amountToman: number, mode?: ZarinPalMode): Promise<ZarinPalVerification> {
  if (!authority || authority.length > 128 || !Number.isSafeInteger(amountToman) || amountToman <= 0) throw badRequest("اطلاعات تأیید پرداخت نامعتبر است");
  const cfg = await config(mode);
  const payload = await postJson(cfg.apiBase + "/verify.json", { merchant_id: cfg.merchantId, authority, amount: amountToman }, cfg.timeoutSeconds);
  const data = payload.data ?? {};
  const code = Number(data.code);
  return {
    ok: code === 100 || code === 101,
    code: Number.isFinite(code) ? code : -1,
    message: typeof data.message === "string" ? data.message : "",
    refId: data.ref_id == null ? null : String(data.ref_id),
    cardMask: typeof data.card_pan === "string" ? data.card_pan : null,
  };
}

export async function getPaymentCallbackUrl() {
  const saved = await getPaymentGatewayConfigPrivate();
  const base = saved.callbackBaseUrl.trim() || process.env.PAYMENT_CALLBACK_BASE_URL?.trim() || process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!base) throw new Error("نشانی بازگشت پرداخت در تنظیمات درگاه تعریف نشده است");
  const url = new URL("/api/payments/zarinpal/callback", base);
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") throw new Error("ZarinPal callback URL must use HTTPS in production");
  return url.toString();
}
