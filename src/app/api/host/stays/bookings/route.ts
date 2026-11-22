import { handler, ok } from "@/server/http";
import { requireUser } from "@/server/session";
import { hostStayBookings } from "@/server/services/hostStays";

export const GET = handler(async (req: Request) => {
  const user = await requireUser();
  const status = new URL(req.url).searchParams.get("status") ?? "ALL";
  return ok(await hostStayBookings(user, status));
});
