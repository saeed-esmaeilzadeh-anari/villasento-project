import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { handler, badRequest } from "@/server/http";
import { requireRole } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import { readRunImage } from "@/server/lead-crawler/service";

/**
 * Serve one crawled ad image (admin-only preview inside the panel).
 * GET /api/admin/lead-crawler/image?run=<runId>&name=divar-XXXX-1.webp
 *
 * The file name is strictly validated (see safeRunFilePath) so this can only
 * read files inside the run's own images/ folder.
 */
export const GET = handler(async (req: Request): Promise<NextResponse> => {
  await requireRole();
  await limitOrThrow("lead-crawler-image", 300, 60_000);

  const sp = new URL(req.url).searchParams;
  const runId = sp.get("run") ?? "";
  const name = sp.get("name") ?? "";
  if (!runId || !name) throw badRequest("پارامترهای run و name لازم است");

  const file = await readRunImage(runId, name);
  const buf = await readFile(file.absPath);
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const type = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/jpeg";
  return new NextResponse(new Uint8Array(buf), {
    headers: { "content-type": type, "cache-control": "private, max-age=600" },
  });
});
