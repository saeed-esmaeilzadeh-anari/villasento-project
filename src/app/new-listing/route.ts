import { NextResponse } from "next/server";

/**
 * GET /new-listing — legacy bare-path recovery.
 *
 * The "submit a listing" form lives at /#/new-listing (hash SPA surface,
 * owner-panel territory: noindex by design). Google had crawled the bare
 * /new-listing path (404 in GSC "Page indexing → Not found"); visitors and
 * crawlers are permanently redirected to the equivalent hash surface.
 */
export const GET = async (req: Request) => {
  return NextResponse.redirect(new URL("/#/new-listing", req.url), { status: 301 });
};
