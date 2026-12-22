import { handler, ok, parseBody } from "@/server/http";
import { requireUser } from "@/server/session";
import { limitOrThrow, clientIp } from "@/server/rateLimit";
import * as Financial from "@/server/services/financial";
import { z } from "zod";

export const GET = handler(async () => {
  const user = await requireUser();
  return ok(await Financial.getWalletDashboard(user));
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
