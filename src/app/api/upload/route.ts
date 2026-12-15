import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { handler, ok, badRequest, forbidden, ApiError } from "@/server/http";
import { requireUser } from "@/server/session";
import { getUploadLimits, saveImage, saveVideo, removeUpload, registerUploadOwner, isUploadOwner } from "@/server/upload";
import { limitOrThrow } from "@/server/rateLimit";
import { db } from "@/lib/db";

// Sharp is loaded lazily by the image service. Video uploads do not depend on
// a native image-processing binary and this route always runs in Node.js.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isUploadedFile(value: FormDataEntryValue | null): value is File {
  return value !== null &&
    typeof value !== "string" &&
    typeof value.arrayBuffer === "function" &&
    typeof value.name === "string" &&
    typeof value.size === "number";
}

async function handlePost(req: Request) {
  const user = await requireUser();
  await limitOrThrow(`upload:${user.id}`, 60, 3600 * 1000);

  // Reject clearly oversized requests before buffering multipart data.
  const { videoMaxMB } = await getUploadLimits();
  const contentLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > videoMaxMB * 1024 * 1024 + 1024 * 1024) {
    throw new ApiError(413, `حجم درخواست از سقف مجاز آپلود ویدیو (${videoMaxMB} مگابایت) بیشتر است.`, "UPLOAD_REQUEST_TOO_LARGE");
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch (error) {
    console.error("[UPLOAD_MULTIPART_PARSE_ERROR]", error);
    throw new ApiError(400, "خواندن فرم آپلود ناموفق بود؛ حجم فایل و اتصال را بررسی و دوباره تلاش کنید.", "UPLOAD_FORM_INVALID");
  }

  const file = form.get("file");
  if (!isUploadedFile(file)) throw badRequest("فایل ارسال نشده یا فرم آپلود نامعتبر است");

  const rawFolder = form.get("folder");
  const folder = (typeof rawFolder === "string" ? rawFolder : "misc")
    .replace(/[^a-z-]/gi, "")
    .slice(0, 40) || "misc";

  const declaredMime = (file.type || "").toLowerCase();
  const videoByExtension = /\.(mp4|webm)$/i.test(file.name || "");
  const saved = declaredMime.startsWith("video/") || videoByExtension
    ? await saveVideo(file, folder === "misc" ? "videos" : folder)
    : await saveImage(file, folder);
  try {
    await registerUploadOwner(saved.url, user.id);
  } catch (error) {
    await removeUpload(saved.url);
    throw error;
  }
  return ok(saved);
}

/**
 * POST /api/upload
 * All unexpected failures are returned as structured JSON with a request ID.
 * This makes hosting/proxy errors traceable instead of silently falling back
 * to the generic client-side HTTP 500 message.
 */
export async function POST(req: Request) {
  const requestId = randomUUID();
  try {
    const response = await handlePost(req);
    response.headers.set("X-Request-Id", requestId);
    return response;
  } catch (error) {
    if (error instanceof ApiError) {
      return NextResponse.json(
        { error: error.message, code: error.code, requestId },
        { status: error.status, headers: { "X-Request-Id": requestId } },
      );
    }

    console.error("[UPLOAD_REQUEST_FAILED]", { requestId }, error);
    return NextResponse.json(
      {
        error: "خطای داخلی هنگام دریافت یا ذخیره فایل رخ داد. لطفاً با کد پیگیری اعلام‌شده به پشتیبانی مراجعه کنید.",
        code: "UPLOAD_INTERNAL_ERROR",
        requestId,
      },
      { status: 500, headers: { "X-Request-Id": requestId } },
    );
  }
}

/**
 * DELETE /api/upload?url=/api/files/YYYY-MM/name.ext
 * A file is removable only after it has been detached from every property
 * image, video, poster and virtual-tour URL. This protects both the current owner's listings and other
 * hosts' listings while allowing cleanup of orphaned uploads.
 */
export const DELETE = handler(async (req: Request) => {
  const user = await requireUser();
  await limitOrThrow(`upload-del:${user.id}`, 30, 3600 * 1000);
  const url = new URL(req.url).searchParams.get("url") ?? "";
  if (!url.startsWith("/api/files/")) throw badRequest("آدرس فایل نامعتبر است");

  const isAdmin = user.role === "ADMIN" || user.role === "SUPER_ADMIN";
  if (!isAdmin && !(await isUploadOwner(url, user.id))) {
    throw forbidden("فقط مالک فایل یا مدیر سامانه اجازه حذف این رسانه را دارد");
  }
  // A URL may be shared by more than one feature. Never remove the physical
  // file while any persisted record still references it, not just a Property.
  const [
    referencingVideo,
    referencingImage,
    referencingTour,
    referencingArticleCover,
    referencingBannerImage,
    referencingUserAvatar,
    referencingAgentPhoto,
    referencingSupportFile,
    referencingVerificationEvidence,
  ] = await Promise.all([
    db.property.findFirst({
      where: { OR: [{ videoUrl: { contains: url } }, { videoPosterUrl: { contains: url } }] },
      select: { id: true },
    }),
    db.propertyImage.findFirst({ where: { url }, select: { id: true } }),
    db.property.findFirst({ where: { tourUrl: { contains: url } }, select: { id: true } }),
    db.article.findFirst({ where: { coverUrl: url }, select: { id: true } }),
    db.banner.findFirst({ where: { imageUrl: url }, select: { id: true } }),
    db.user.findFirst({ where: { avatarUrl: url }, select: { id: true } }),
    db.agentProfile.findFirst({ where: { photoUrl: url }, select: { id: true } }),
    db.supportMessage.findFirst({ where: { fileUrl: url }, select: { id: true } }),
    db.propertyVerification.findFirst({ where: { evidenceUrl: url }, select: { id: true } }),
  ]);
  if (
    referencingVideo || referencingImage || referencingTour || referencingArticleCover ||
    referencingBannerImage || referencingUserAvatar || referencingAgentPhoto ||
    referencingSupportFile || referencingVerificationEvidence
  ) {
    throw badRequest("این فایل هنوز در یک بخش از سامانه استفاده می‌شود؛ ابتدا آن را از همه سوابق مرتبط جدا کنید");
  }
  const removed = await removeUpload(url);
  if (!removed) throw badRequest("حذف فایل ناموفق بود یا فایل یافت نشد");
  return ok({ ok: true });
});

export function OPTIONS() { return new NextResponse(null, { status: 204 }); }
