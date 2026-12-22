import { handler, ok, parseBody } from "@/server/http";
import { requireRole } from "@/server/session";
import * as Financial from "@/server/services/financial";
import { z } from "zod";

export const GET = handler(async (req: Request) => {
  const user = await requireRole("ADMIN", "SUPER_ADMIN");
  const sp = new URL(req.url).searchParams;
  return ok(await Financial.adminFinanceOverview(user, sp.get("q") ?? undefined));
});

export const POST = handler(async (req: Request) => {
  const user = await requireRole("ADMIN", "SUPER_ADMIN");
  const body = await parseBody(req, z.discriminatedUnion("action", [
    z.object({ action: z.literal("adjust"), userId: z.string().min(1), amount: z.number().int().positive(), direction: z.enum(["CREDIT", "DEBIT"]), reason: z.string().trim().min(5).max(500), idempotencyKey: z.string().uuid() }),
    z.object({ action: z.literal("refund-to-wallet"), paymentId: z.string().min(1), amount: z.number().int().positive(), reason: z.string().trim().min(5).max(500), idempotencyKey: z.string().uuid() }),
    z.object({ action: z.literal("wallet-status"), walletId: z.string().min(1), status: z.enum(["ACTIVE", "SUSPENDED", "BLOCKED"]), reason: z.string().trim().min(5).max(500) }),
    z.object({ action: z.literal("reconcile") }),
  ]));
  if (body.action === "adjust") return ok(await Financial.adminAdjustWallet(user, body));
  if (body.action === "refund-to-wallet") return ok(await Financial.adminRefundToWallet(user, body));
  if (body.action === "wallet-status") return ok(await Financial.adminSetWalletStatus(user, body));
  return ok(await Financial.reconcileFinancialRecords(user));
});
