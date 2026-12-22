import { handler, ok, parseBody, badRequest, forbidden } from "@/server/http";
import { requireUser } from "@/server/session";
import { clientIp, limitOrThrow } from "@/server/rateLimit";
import { db } from "@/lib/db";
import * as Pay from "@/server/services/payments";
import { z } from "zod";

export const GET = handler(async (req: Request) => {
  const user = await requireUser();
  const authority = new URL(req.url).searchParams.get("authority");
  if (!authority) throw badRequest("authority الزامی است");
  const payment = await db.financialPayment.findUnique({ where: { authority }, include: { booking: { select: { id: true, code: true, status: true } } } });
  if (!payment) throw badRequest("تراکنش یافت نشد");
  if (payment.userId !== user.id && user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") throw forbidden();
  return ok(payment);
});

export const POST = handler(async (req: Request) => {
  const body = await parseBody(req, z.object({ action: z.literal("start"), bookingId: z.string().min(1), idempotencyKey: z.string().uuid() }));
  const user = await requireUser();
  await limitOrThrow(`payment-start:${user.id}:${clientIp(req)}`, 6, 60000, "تعداد درخواست‌های پرداخت زیاد است؛ کمی بعد تلاش کنید");
  return ok(await Pay.startPayment(user, body.bookingId, body.idempotencyKey));
});
