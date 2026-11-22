import { handler, ok, parseBody } from "@/server/http";
import { requireUser } from "@/server/session";
import * as HostStays from "@/server/services/hostStays";
import { z } from "zod";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  return ok(await HostStays.getHostStayCalendar(user, id, sp.get("from") ?? undefined, sp.get("to") ?? undefined));
});

const calendarSchema = z.object({
  items: z.array(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    price: z.number().int().positive().nullable(),
    isBlocked: z.boolean(),
    note: z.string().max(250).nullable().optional(),
  })).min(1).max(180),
});

export const PUT = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const body = await parseBody(req, calendarSchema);
  return ok(await HostStays.saveHostStayCalendar(user, id, body.items));
});
