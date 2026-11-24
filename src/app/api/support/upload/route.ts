import { handler, ok, badRequest } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { resolveIdentity, saveSupportFile } from "@/server/services/support";
import { limitOrThrow } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SUPPORT_FILE_MAX_MB = 10;

function isUploadedFile(value: FormDataEntryValue | null): value is File {
  return value !== null &&
    typeof value !== "string" &&
    typeof value.arrayBuffer === "function" &&
    typeof value.name === "string" &&
    typeof value.size === "number";
}

/** POST /api/support/upload — private attachment for a support message.
 *  Magic-byte validated (JPG/PNG/WebP/PDF), stored outside the public files tree. */
export const POST = handler(async (req: Request) => {
  const user = await getCurrentUser();
  const identity = await resolveIdentity(user);
  const contentLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > (SUPPORT_FILE_MAX_MB + 1) * 1024 * 1024) {
    throw badRequest(`حجم درخواست از سقف مجاز (${SUPPORT_FILE_MAX_MB} مگابایت) بیشتر است`);
  }
  await limitOrThrow(
    identity.kind === "user" ? `supupl:${identity.user.id}` : `supupl:${identity.token}`,
    30, 3600_000, "تعداد آپلودها بیش از حد مجاز است"
  );

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw badRequest("خواندن فرم آپلود ناموفق بود؛ دوباره تلاش کنید");
  }
  const file = form.get("file");
  if (!isUploadedFile(file)) throw badRequest("فایل ارسال نشده است");

  const buffer = Buffer.from(await file.arrayBuffer());
  const saved = await saveSupportFile(identity, {
    name: file.name || "file",
    type: file.type || "",
    size: buffer.length,
    buffer,
  });
  return ok({ fileRef: saved.fileRef, mime: saved.mime, size: saved.size });
});
