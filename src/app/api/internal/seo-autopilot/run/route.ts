import { timingSafeEqual } from "node:crypto";
import { handler, ok, unauthorized, ApiError } from "@/server/http";
import { runSeoAutopilot } from "@/server/seo-autopilot/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 900;

function validCronSecret(req: Request): boolean {
  const expected = process.env.SEO_AUTOPILOT_CRON_SECRET?.trim() ?? "";
  if (expected.length < 32) return false;

  const authorization = req.headers.get("authorization") ?? "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!supplied) return false;

  const left = Buffer.from(supplied, "utf8");
  const right = Buffer.from(expected, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * POST /api/internal/seo-autopilot/run
 * Intended for cPanel Cron only. Uses a dedicated secret, not an admin cookie.
 */
export const POST = handler(async (req: Request) => {
  if (!process.env.SEO_AUTOPILOT_CRON_SECRET || process.env.SEO_AUTOPILOT_CRON_SECRET.trim().length < 32) {
    throw new ApiError(503, "کلید اجرای Cron دستیار سئو روی سرور تنظیم نشده است.");
  }
  if (!validCronSecret(req)) throw unauthorized("اعتبارسنجی Cron ناموفق است.");

  const result = await runSeoAutopilot({ trigger: "CRON" });
  return ok(result, { status: result.skipped ? 202 : 200 });
});
