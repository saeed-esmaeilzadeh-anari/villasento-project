import { handler, ok } from "@/server/http";
import { stayAvailability } from "@/server/services/stays";

/**
 * GET /api/stays/[ref]/availability?months=6
 * Per-night price + blocked/booked flags for the booking calendar (real rows
 * from CalendarDay + active Bookings, same overlap rule as the booking guard).
 */
export const GET = handler(async (req: Request, ctx: { params: Promise<{ ref: string }> }) => {
  const { ref } = await ctx.params;
  const months = Number(new URL(req.url).searchParams.get("months")) || 6;
  return ok(await stayAvailability(decodeURIComponent(ref), months));
});
