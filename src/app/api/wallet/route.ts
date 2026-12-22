import { handler, ok, parseBody, badRequest } from "@/server/http";
import { requireUser } from "@/server/session";
import { limitOrThrow, clientIp } from "@/server/rateLimit";
import * as Financial from "@/server/services/financial";
import { z } from "zod";

export const GET = handler(async (req: Request) => {
  const user = await requireUser();
  const sp = new URL(req.url).searchParams;
  const page = sp.has("page") ? Number(sp.get("page")) : 1;
  const pageSize = sp.has("pageSize") ? Number(sp.get("pageSize")) : 20;
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 50) throw badRequest("پارامتر صفحه‌بندی کیف پول نامعتبر است");
  return ok(await Financial.getWalletDashboard(user, {
    page, pageSize, type: sp.get("type") || undefined, status: sp.get("status") || undefined,
    from: sp.get("from") || undefined, to: sp.get("to") || undefined,
  }));
});

export const POST = handler(async (req: Request) => {
  const user = await requireUser();
  await limitOrThrow(`wallet:${user.id}:${clientIp(req)}`, 8, 60000, "تعداد درخواست‌های مالی زیاد است؛ کمی بعد تلاش کنید");
  const body = await parseBody(req, z.discriminatedUnion("action", [
    z.object({ action: z.literal("topup"), amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), idempotencyKey: z.string().uuid() }),
    z.object({ action: z.literal("pay-booking"), bookingId: z.string().min(1), idempotencyKey: z.string().uuid() }),
  ]));
  if (body.action === "topup") return ok(await Financial.startWalletTopup(user, body.amount, body.idempotencyKey));
  return ok(await Financial.payBookingFromWallet(user, body.bookingId, body.idempotencyKey));
});
