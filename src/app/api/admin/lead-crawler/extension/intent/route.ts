import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, ok, parseBody } from "@/server/http";
import { requireRole } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import * as LC from "@/server/lead-crawler/service";

export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireRole();
  await limitOrThrow("lead-crawler-extension-intent:" + user.id, 12, 60 * 60_000, "تعداد درخواست اتصال افزونه بیش از حد مجاز است.");
  const body = await parseBody(req, z.object({
    source: z.enum(["divar", "both"]),
    city: z.string().trim().min(2).max(80),
    category: z.string().trim().min(2).max(60),
    maxItems: z.number().int().min(1).max(120).optional(),
    maxPages: z.number().int().min(1).max(15).optional(),
    delayMs: z.number().int().min(400).max(10_000).optional(),
    includeImages: z.boolean().optional(),
  }));
  return ok(LC.createDivarExtensionIntent(user, body));
});
