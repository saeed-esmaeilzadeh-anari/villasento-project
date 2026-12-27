import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { handler } from "@/server/http";
import { requireRole } from "@/server/session";
import { limitOrThrow } from "@/server/rateLimit";
import { readRunArtifact } from "@/server/lead-crawler/service";

/**
 * Download a run artifact (Excel workbook or raw JSONL log).
 * GET /api/admin/lead-crawler/download?run=<runId>&kind=excel|jsonl
 */
export const GET = handler(async (req: Request): Promise<NextResponse> => {
  await requireRole();
  await limitOrThrow("lead-crawler-download", 60, 60_000, "تعداد دانلودها بیش از حد مجاز است؛ کمی بعد تلاش کنید.");

  const sp = new URL(req.url).searchParams;
  const runId = sp.get("run") ?? "";
  const kind = sp.get("kind") === "jsonl" ? "jsonl" : "excel";

  const file = await readRunArtifact(runId, kind);
  const buf = await readFile(file.absPath);
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "content-type":
        kind === "jsonl"
          ? "application/x-ndjson; charset=utf-8"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${encodeURIComponent(file.fileName)}"`,
      "cache-control": "no-store",
    },
  });
});
