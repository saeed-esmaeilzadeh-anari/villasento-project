import { handler, ok } from "@/server/http";
import { requireUser } from "@/server/session";
import * as HostStays from "@/server/services/hostStays";

/** GET /api/host/stays/earnings — real host earnings aggregates (no estimates) */
export const GET = handler(async () => {
  const user = await requireUser();
  return ok(await HostStays.hostEarnings(user));
});
