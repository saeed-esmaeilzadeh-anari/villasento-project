import { handler, ok } from "@/server/http";
import { requireUser } from "@/server/session";
import { myLoyalty } from "@/server/services/loyalty";

/** GET /api/me/loyalty — referral code, credit balance and ledger */
export const GET = handler(async () => {
  const user = await requireUser();
  return ok(await myLoyalty(user));
});
