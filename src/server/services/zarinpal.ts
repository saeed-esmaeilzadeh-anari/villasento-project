import { badRequest } from "../http";

export type ZarinPalVerification = { ok: boolean; code: number; message: string; refId: string | null; cardMask: string | null };

function config() {
  const merchantId = process.env.ZARINPAL_MERCHANT_ID?.trim();
  if (!merchantId) throw new Error("ZARINPAL_MERCHANT_ID is not configured");
  const mode = (process.env.ZARINPAL_MODE || "sandbox").trim().toLowerCase();
  if (mode !== "sandbox" && mode !== "production") throw new Error("ZARINPAL_MODE must be sandbox or production");
  if (process.env.NODE_ENV === "production" && mode !== "production") throw new Error("ZARINPAL_MODE must explicitly be production on the production host");
  const apiBase = (process.env.ZARINPAL_API_BASE_URL?.trim() ||
    (mode === "sandbox" ? "https://sandbox.zarinpal.com/pg/v4/payment" : "https://api.zarinpal.com/pg/v4/payment")).replace(/\/+$/, "");
  const paymentBase = (process.env.ZARINPAL_PAYMENT_BASE_URL?.trim() ||
    (mode === "sandbox" ? "https://sandbox.zarinpal.com/pg/StartPay" : "https://www.zarinpal.com/pg/StartPay")).replace(/\/+$/, "");
  return { merchantId, apiBase, paymentBase };
}

async function postJson(url: string, body: Record<string, unknown>) {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15000), cache: "no-store",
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
  amountToman: number; callbackUrl: string; description: string; mobile?: string; email?: string | null; referrerId?: string;
}) {
  if (!Number.isSafeInteger(input.amountToman) || input.amountToman <= 0) throw badRequest("مبلغ پرداخت نامعتبر است");
  const { merchantId, apiBase, paymentBase } = config();
  const metadata: Record<string, string> = {};
  if (input.mobile) metadata.mobile = input.mobile;
  if (input.email) metadata.email = input.email;
  const payload = await postJson(`${apiBase}/request.json`, {
    merchant_id: merchantId, amount: input.amountToman, currency: "IRT",
    callback_url: input.callbackUrl, description: input.description.slice(0, 500),
    ...(Object.keys(metadata).length ? { metadata } : {}),
    ...(input.referrerId ? { referrer_id: input.referrerId } : {}),
  });
  const data = payload.data ?? {};
  const code = Number(data.code);
  const authority = typeof data.authority === "string" ? data.authority : "";
  if (code !== 100 || !authority) {
    const message = typeof data.message === "string" ? data.message : "درخواست پرداخت توسط زرین‌پال پذیرفته نشد";
    throw new Error(`ZarinPal request failed (code ${Number.isFinite(code) ? code : "unknown"}): ${message}`);
  }
  return { authority, redirectUrl: `${paymentBase}/${encodeURIComponent(authority)}`, providerCode: code };
}

export async function verifyZarinPalPayment(authority: string, amountToman: number): Promise<ZarinPalVerification> {
  const { merchantId, apiBase } = config();
  const payload = await postJson(`${apiBase}/verify.json`, {
    merchant_id: merchantId, authority, amount: amountToman,
  });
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

export function getPaymentCallbackUrl() {
  const base = process.env.PAYMENT_CALLBACK_BASE_URL?.trim() || process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!base) throw new Error("PAYMENT_CALLBACK_BASE_URL or NEXT_PUBLIC_SITE_URL must be configured");
  const url = new URL("/api/payments/zarinpal/callback", base);
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") throw new Error("ZarinPal callback URL must use HTTPS in production");
  return url.toString();
}
