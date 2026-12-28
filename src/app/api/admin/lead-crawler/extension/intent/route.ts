import { NextResponse } from "next/server";
import { z } from "zod";
import { handler, ok, parseBody, forbidden } from "@/server/http";
import { requireRole } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import * as LC from "@/server/lead-crawler/service";

/**
 * Validate the browser Origin against known public site origins.
 *
 * Do not compare it with new URL(req.url).origin: behind LiteSpeed/cPanel or
 * another reverse proxy, req.url can be reconstructed with an internal host
 * or protocol even though the browser sent a valid same-site Origin.
 * We keep an explicit production allowlist and add the configured origin
 * (for local development or a deliberate canonical-host change).
 */
function isTrustedSiteOrigin(origin: string | null, requestUrl: string): boolean {
  if (!origin) return false;

  const allowedOrigins = new Set([
    "https://vilasento.ir",
    "https://www.vilasento.ir",
  ]);

  const configuredSiteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configuredSiteUrl) {
    try {
      const configured = new URL(configuredSiteUrl);
      if (configured.protocol === "https:" || process.env.NODE_ENV !== "production") {
        allowedOrigins.add(configured.origin);
      }
    } catch {
      // Ignore malformed environment configuration; production origins stay explicit.
    }
  }

  // Local development may use a non-production hostname/port.
  if (process.env.NODE_ENV !== "production") {
    try {
      allowedOrigins.add(new URL(requestUrl).origin);
    } catch {
      // Invalid request URL cannot add an allowed origin.
    }
  }

  return allowedOrigins.has(origin);
}

export const POST = handler(async (req: Request): Promise<NextResponse> => {
  const origin = req.headers.get("origin");
  if (!isTrustedSiteOrigin(origin, req.url)) {
    throw forbidden("درخواست از مبدأ مجاز ویلاسنتو ارسال نشده است.");
  }

  const user = await requireRole();
  await limitOrThrow("lead-crawler-run:" + user.id, 4, 60 * 60_000, "سقف اجرای خزنده: ۴ بار در هر ساعت. بین اجراها صبر کنید.");
  const body = await parseBody(req, z.object({
    // "sheypoor" is allowed so the extension relays the Sheypoor session too;
    // sheypoor-only runs do not need a Divar session.
    source: z.enum(["divar", "both", "sheypoor"]),
    city: z.string().trim().min(2).max(80),
    category: z.string().trim().min(2).max(60),
    maxItems: z.number().int().min(1).max(120).optional(),
    maxPages: z.number().int().min(1).max(15).optional(),
    delayMs: z.number().int().min(400).max(10_000).optional(),
    includeImages: z.boolean().optional(),
    // Optional single-ad manual diagnostic («تشخیص وضعیت تماس»): Divar ad code.
    adCode: z.string().trim().regex(/^[A-Za-z0-9-]{4,40}$/, "کد آگهی معتبر نیست").optional(),
  }));
  return ok(LC.createDivarExtensionIntent(user, body));
});
