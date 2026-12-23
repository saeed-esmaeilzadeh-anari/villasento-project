import { badRequest } from "../http";

export type ZarinPalMode = "sandbox" | "production";
export type ZarinPalVerification = { ok: boolean; code: number; message: string; refId: string | null; cardMask: string | null };

function config(modeOverride?: ZarinPalMode) {
  const mode = (modeOverride ?? process.env.ZARINPAL_MODE ?? "sandbox").trim().toLowerCase() as ZarinPalMode;
  if (mode !== "sandbox" && mode !== "production") throw new Error("ZARINPAL_MODE must be sandbox or production");
  if (process.env.NODE_ENV === "production" && mode !== "production") {
    throw new Error("ZARINPAL_MODE must explicitly be production on the production host");
  }

  // Keep the old single-variable setup working in local Sandbox, while allowing
  // separate credentials so a developer cannot accidentally mix environments.
  const merchantId = (mode === "sandbox"
    ? process.env.ZARINPAL_SANDBOX_MERCHANT_ID?.trim() || process.env.ZARINPAL_MERCHANT_ID?.trim()
    : process.env.ZARINPAL_MERCHANT_ID?.trim());
  if (!merchantId) {
    throw new Error(mode === "sandbox"
      ? "ZARINPAL_SANDBOX_MERCHANT_ID or ZARINPAL_MERCHANT_ID is not configured"
      : "ZARINPAL_MERCHANT_ID is not configured");
  }

  const apiBase = (process.env.ZARINPAL_API_BASE_URL?.trim() ||
    (mode === "sandbox" ? "https://sandbox.zarinpal.com/pg/v4/payment" : "https://payment.zarinpal.com/pg/v4/payment")).replace(/\/+$/, "");
  const paymentBase = (process.env.ZARINPAL_PAYMENT_BASE_URL?.trim() ||
    (mode === "sandbox" ? "https://sandbox.zarinpal.com/pg/StartPay" : "https://payment.zarinpal.com/pg/StartPay")).replace(/\/+$/, "");
  return { merchantId, apiBase, paymentBase, mode };
}

export function getZarinPalMode(): ZarinPalMode {
  return config().mode;
}

export function getZarinPalPaymentUrl(authority: string, mode?: ZarinPalMode) {
  if (!authority || authority.length > 128) throw badRequest("شناسه درگاه نامعتبر است");
  const { paymentBase } = config(mode);
  return paymentBase + "/" + encodeURIComponent(authority);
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
  const { merchantId, apiBase, mode } = config();
  const payload = await postJson(apiBase + "/request.json", {
    merchant_id: merchantId, amount: input.amountToman, currency: "IRT",
    callback_url: input.callbackUrl, description: input.description.slice(0, 500),
    ...(input.mobile ? { mobile: input.mobile } : {}),
    ...(input.email ? { email: input.email } : {}),
    ...(input.referrerId ? { referrer_id: input.referrerId } : {}),
  });
  const data = payload.data ?? {};
  const code = Number(data.code);
  const authority = typeof data.authority === "string" ? data.authority : "";
  if (code !== 100 || !authority) {
    const message = typeof data.message === "string" ? data.message : "درخواست پرداخت توسط زرین‌پال پذیرفته نشد";
    throw new Error("ZarinPal request failed (code " + (Number.isFinite(code) ? code : "unknown") + "): " + message);
  }
  return { authority, redirectUrl: getZarinPalPaymentUrl(authority, mode), providerCode: code, mode };
}

export async function verifyZarinPalPayment(
  authority: string,
  amountToman: number,
  mode?: ZarinPalMode,
): Promise<ZarinPalVerification> {
  const { merchantId, apiBase } = config(mode);
  const payload = await postJson(apiBase + "/verify.json", {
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
