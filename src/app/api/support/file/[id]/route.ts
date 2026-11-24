import { readFile, stat } from "node:fs/promises";
import { getCurrentUser } from "@/server/session";
import { resolveIdentity, resolveMessageFile } from "@/server/services/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/support/file/[id] — authenticated download of a support attachment.
 *  Only conversation participants (owner/guest/agent) can fetch the bytes. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const user = await getCurrentUser();
    const identity = await resolveIdentity(user);
    const { full, mime, name } = await resolveMessageFile(identity, id);
    const st = await stat(full);
    if (!st.isFile()) return new Response("Not found", { status: 404 });
    const data = await readFile(full);
    const inline = mime.startsWith("image/") || mime === "application/pdf";
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": mime,
        "Content-Length": String(st.size),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    const status = typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: number }).status) || 400
      : 400;
    const message = typeof err === "object" && err !== null && "message" in err
      ? String((err as { message?: string }).message)
      : "دریافت فایل ناموفق بود";
    return Response.json({ error: message }, { status });
  }
}
