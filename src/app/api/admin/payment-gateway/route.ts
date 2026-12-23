import { handler, ok, parseBody, forbidden } from "@/server/http";
import { requireUser } from "@/server/session";
import { getPaymentGatewayConfigPublic, savePaymentGatewayConfig } from "@/server/services/payment-gateway-settings";
import { z } from "zod";

const schema = z.object({
  action: z.enum(["save", "test"]),
  enabled: z.boolean().optional(),
  mode: z.enum(["sandbox", "production"]).optional(),
  sandboxMerchantId: z.string().max(200).optional(),
  productionMerchantId: z.string().max(200).optional(),
  apiBaseUrl: z.string().max(500).optional(),
  paymentBaseUrl: z.string().max(500).optional(),
  callbackBaseUrl: z.string().max(500).optional(),
  timeoutSeconds: z.number().int().min(5).max(60).optional(),
  minimumAmount: z.number().int().positive().optional(),
  maximumAmount: z.number().int().positive().optional(),
});

export const GET = handler(async () => {
  const user = await requireUser();
  if (!["ADMIN", "SUPER_ADMIN"].includes(user.role)) throw forbidden("فقط مدیران سامانه دسترسی دارند");
  return ok(await getPaymentGatewayConfigPublic());
});

export const POST = handler(async (req: Request) => {
  const user = await requireUser();
  const body = await parseBody(req, schema);
  if (body.action === "test") {
    const config = await getPaymentGatewayConfigPublic();
    const configured = config.enabled && (config.mode === "sandbox" ? config.sandboxConfigured : config.productionConfigured);
    return ok({
      success: Boolean(configured),
      mode: config.mode,
      message: configured
        ? "تنظیمات پایه کامل است. این بررسی فقط اعتبار پیکربندی را می‌سنجد و هیچ تراکنش یا درخواست مالی ایجاد نمی‌کند."
        : "درگاه فعال نیست یا شناسه پذیرنده محیط انتخاب‌شده تنظیم نشده است.",
    });
  }
  const { action: _action, ...patch } = body;
  return ok(await savePaymentGatewayConfig(user, patch));
});
