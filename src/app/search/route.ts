import { NextResponse } from "next/server";

/**
 * GET /search — legacy bare-path recovery.
 *
 * The search UI lives at /#/search (hash SPA surface; internal search results
 * are intentionally not a separate indexable URL). Google had crawled the bare
 * /search path (404 in GSC "Page indexing → Not found"); it is redirected
 * permanently to the equivalent hash surface, query string carried into the
 * hash so /search?cityId=x still opens the filtered view.
 */
export const GET = async (req: Request) => {
  const { searchParams } = new URL(req.url);
  const qs = searchParams.toString();
  return NextResponse.redirect(new URL(`/#/search${qs ? `?${qs}` : ""}`, req.url), {
    status: 301,
  });
};
