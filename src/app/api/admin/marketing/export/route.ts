import { NextResponse } from "next/server";
import { handler, forbidden } from "@/server/http";
import { requireUser } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import * as Marketing from "@/server/services/marketing";

/**
 * CSV export endpoint with permission checks + audit logging.
 * GET /api/admin/marketing/export?includeFullPhones=1&status=...
 *
 * - ADMIN: masked phone numbers only.
 * - SUPER_ADMIN + explicit includeFullPhones=1: full numbers, audited as
 *   `marketing.lead.export.full` (anti bulk-exfiltration control).
 */
export const GET = handler(async (req: Request): Promise<NextResponse> => {
  const user = await requireUser();
  const sp = new URL(req.url).searchParams;
  const includeFullPhones = sp.get("includeFullPhones") === "1";
  if (includeFullPhones) {
    await limitOrThrow("mkt-export-full:" + user.id, 2, 60_000);
  }

  const csv = await Marketing.exportLeads(user, {
    q: sp.get("q") ?? undefined,
    status: sp.get("status") ?? "ALL",
    source: sp.get("source") ?? "ALL",
    consent: sp.get("consent") ?? "ALL",
    city: sp.get("city") ?? undefined,
  }, includeFullPhones);

  return new NextResponse("\uFEFF" + csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="vilasento-leads-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
});

// Export is read-only; POST intentionally unsupported.
export const POST = handler(async (): Promise<NextResponse> => {
  throw forbidden("خروجی CSV فقط با متد GET مجاز است");
});
