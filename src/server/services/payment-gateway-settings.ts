import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { audit } from "@/server/audit";
import type { SafeUser } from "@/server/session";
import { forbidden, badRequest } from "@/server/http";

export type PaymentEnvironment = "sandbox" | "production";
type StoredConfig = {
  enabled: boolean;
  mode: PaymentEnvironment;
  sandboxMerchantId: string;
  productionMerchantId: string;
  apiBaseUrl: string;
  paymentBaseUrl: string;
  callbackBaseUrl: string;
  timeoutSeconds: number;
  minimumAmount: number;
  maximumAmount: number;
  updatedAt: string;
};
const KEY = "payment.gateway.zarinpal.v1";
export function isSandboxRuntimeAllowed(callbackBaseUrl?: string) {
  if (process.env.NODE_ENV !== "production") return true;
  if (process.env.PAYMENT_RUNTIME_ENV !== "staging" || process.env.PAYMENT_ALLOW_SANDBOX_IN_STAGING !== "true") return false;
  const expectedHost = process.env.PAYMENT_STAGING_HOST?.trim().toLowerCase();
  if (!expectedHost || expectedHost === "vilasento.ir" || expectedHost === "www.vilasento.ir") return false;
  try {
    const base = callbackBaseUrl?.trim() || process.env.PAYMENT_CALLBACK_BASE_URL?.trim() || "";
    return Boolean(base && new URL(base).hostname.toLowerCase() === expectedHost);
  } catch { return false; }
}
const defaults = (): StoredConfig => ({
  enabled: true,
  mode: (process.env.ZARINPAL_MODE === "production" ? "production" : "sandbox"),
  sandboxMerchantId: process.env.ZARINPAL_SANDBOX_MERCHANT_ID?.trim() ?? "",
  productionMerchantId: process.env.ZARINPAL_MERCHANT_ID?.trim() ?? "",
  apiBaseUrl: "",
  paymentBaseUrl: "",
  callbackBaseUrl: process.env.PAYMENT_CALLBACK_BASE_URL?.trim() || process.env.NEXT_PUBLIC_SITE_URL?.trim() || "",
  timeoutSeconds: 15,
  minimumAmount: Number(process.env.WALLET_MIN_TOPUP_AMOUNT || 10000),
  maximumAmount: Number(process.env.WALLET_MAX_TOPUP_AMOUNT || 100000000),
  updatedAt: new Date(0).toISOString(),
});
function encryptionKey() {
  const secret = process.env.PAYMENT_CONFIG_ENCRYPTION_KEY?.trim() || process.env.AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) throw new Error("برای ذخیره امن تنظیمات درگاه، PAYMENT_CONFIG_ENCRYPTION_KEY یا AUTH_SECRET حداقل ۳۲ کاراکتری لازم است");
  return createHash("sha256").update(secret).digest();
}
function encrypt(value: StoredConfig) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}
function decrypt(value: string): StoredConfig {
  const [version, iv, tag, data] = value.split(".");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("ساختار تنظیمات رمزگذاری‌شده درگاه معتبر نیست");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return { ...defaults(), ...JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8")) };
}
export async function getPaymentGatewayConfigPrivate(): Promise<StoredConfig> {
  const row = await db.systemSetting.findUnique({ where: { key: KEY } });
  if (!row) return defaults();
  try { return decrypt(row.value); }
  catch (error) {
    console.error("[PAYMENT_CONFIG_DECRYPT_FAILED]", error instanceof Error ? error.message : "unknown");
    throw new Error("تنظیمات امن درگاه قابل خواندن نیست؛ کلید رمزگذاری سرور را بررسی کنید");
  }
}
export async function getPaymentGatewayConfigPublic() {
  const c = await getPaymentGatewayConfigPrivate();
  const mode = c.mode;
  const merchant = mode === "sandbox" ? c.sandboxMerchantId : c.productionMerchantId;
  return {
    enabled: c.enabled, mode,
    sandboxConfigured: Boolean(c.sandboxMerchantId),
    productionConfigured: Boolean(c.productionMerchantId),
    activeMerchantMasked: merchant ? "••••••••" + merchant.slice(-6) : "",
    apiBaseUrl: c.apiBaseUrl, paymentBaseUrl: c.paymentBaseUrl,
    callbackBaseUrl: c.callbackBaseUrl, timeoutSeconds: c.timeoutSeconds,
    minimumAmount: c.minimumAmount, maximumAmount: c.maximumAmount,
    updatedAt: c.updatedAt,
    encryptionReady: (process.env.PAYMENT_CONFIG_ENCRYPTION_KEY?.trim() || process.env.AUTH_SECRET?.trim() || "").length >= 32,
    productionRuntime: process.env.NODE_ENV === "production",
    sandboxAllowed: isSandboxRuntimeAllowed(c.callbackBaseUrl),
  };
}
export async function savePaymentGatewayConfig(user: SafeUser, input: Partial<StoredConfig>) {
  if (!["ADMIN", "SUPER_ADMIN"].includes(user.role)) throw forbidden("فقط مدیران سامانه مجاز به تغییر تنظیمات درگاه هستند");
  const previous = await getPaymentGatewayConfigPrivate();
  const next: StoredConfig = { ...previous, ...input, updatedAt: new Date().toISOString() };
  if (next.mode !== "sandbox" && next.mode !== "production") throw badRequest("محیط پرداخت نامعتبر است");
  if (next.enabled && next.mode === "sandbox" && !isSandboxRuntimeAllowed(next.callbackBaseUrl)) throw badRequest("Sandbox فقط در توسعه محلی یا Staging مجاز است؛ محیط Production اصلی نمی‌تواند Sandbox را فعال کند");
  if (!Number.isSafeInteger(next.timeoutSeconds) || next.timeoutSeconds < 5 || next.timeoutSeconds > 60) throw badRequest("مهلت پاسخ باید بین ۵ تا ۶۰ ثانیه باشد");
  if (!Number.isSafeInteger(next.minimumAmount) || !Number.isSafeInteger(next.maximumAmount) || next.minimumAmount < 1 || next.maximumAmount < next.minimumAmount) throw badRequest("محدوده مبلغ پرداخت معتبر نیست");
  for (const [label, url] of [["نشانی بازگشت", next.callbackBaseUrl], ["نشانی API", next.apiBaseUrl], ["نشانی پرداخت", next.paymentBaseUrl]] as const) {
    if (url) { try { const parsed = new URL(url); if (!["https:", "http:"].includes(parsed.protocol)) throw new Error(); } catch { throw badRequest(label + " معتبر نیست"); } }
  }
  if (next.enabled && next.mode === "sandbox" && !next.sandboxMerchantId.trim()) throw badRequest("شناسه پذیرنده Sandbox را وارد کنید");
  if (next.enabled && next.mode === "production" && !next.productionMerchantId.trim()) throw badRequest("شناسه پذیرنده Production را وارد کنید");
  if (next.mode === "production" && process.env.NODE_ENV === "production" && !next.callbackBaseUrl.startsWith("https://")) throw badRequest("نشانی بازگشت در Production باید HTTPS باشد");
  const rowValue = encrypt(next);
  await db.systemSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: rowValue }, update: { value: rowValue } });
  await audit({ actorId: user.id, action: "PAYMENT_GATEWAY_CONFIG_UPDATED", entity: "SystemSetting", entityId: KEY, meta: { mode: next.mode, enabled: next.enabled, changedFields: Object.keys(input).filter(k => !/merchant/i.test(k)), credentialsUpdated: Boolean(input.sandboxMerchantId || input.productionMerchantId) } });
  return getPaymentGatewayConfigPublic();
}
