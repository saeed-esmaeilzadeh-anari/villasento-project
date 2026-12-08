import { NextResponse } from "next/server";
import { resolveShareClick } from "@/server/growth/shares";

/**
 * GET /go/[code] — tracked share-link redirect.
 *
 * Counts ONE aggregated click (no IP, no fingerprint, no raw hit row) and
 * 302-redirects to the real target with the link's UTM parameters appended.
 * Unknown codes fall through to the home page — no error page noise.
 */
export const GET = async (
  _req: Request,
  ctx: { params: Promise<{ code: string }> }
) => {
  const { code } = await ctx.params;
  const target = await resolveShareClick(code).catch(() => null);
  if (!target) {
    return NextResponse.redirect(new URL("/", _req.url), { status: 302 });
  }
  return NextResponse.redirect(target, { status: 302 });
};
