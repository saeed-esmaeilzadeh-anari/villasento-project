import { mkdir, writeFile, unlink, readFile } from "node:fs/promises";
import { dirname, relative, resolve, sep, isAbsolute } from "node:path";
import { randomBytes } from "node:crypto";
import { ApiError, badRequest } from "./http";
import { getSetting } from "./settings";
import { UPLOAD_ROOT, UPLOAD_OWNER_ROOT } from "./uploadStorage";

const IMAGE_MIME = ["image/jpeg", "image/png", "image/webp"] as const;
const DEFAULT_IMAGE_MAX_MB = 5;
const DEFAULT_VIDEO_MAX_MB = 50;
const HARD_IMAGE_MAX_MB = 25;
const HARD_VIDEO_MAX_MB = 100;

type ImageFormat = "jpeg" | "png" | "webp";
type SharpFactory = typeof import("sharp");

export type UploadResult = { url: string; width: number; height: number; size: number };
export type VideoUploadResult = { url: string; size: number; kind: "mp4" | "webm" };

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String((error as { code?: unknown }).code ?? "");
  }
  return "";
}

/** Settings are optional for upload availability; DB hiccups use safe defaults. */
async function getUploadLimit(key: string, fallback: number, hardMax: number): Promise<number> {
  try {
    const raw = await getSetting(key);
    const parsed = raw == null || raw.trim() === "" ? fallback : Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.min(parsed, hardMax);
  } catch (error) {
    console.error("[UPLOAD_SETTINGS_FALLBACK]", { key, error });
    return fallback;
  }
}

/** Convert storage failures into actionable API responses without leaking paths. */
async function persistUpload(fullPath: string, data: Buffer): Promise<void> {
  try {
    await mkdir(dirname(fullPath), { recursive: true });
    await writeFile(fullPath, data, { flag: "wx" });
  } catch (error) {
    const code = errorCode(error);
    console.error("[UPLOAD_STORAGE_ERROR]", { code, error });

    if (code === "ENOSPC" || code === "EDQUOT") {
      throw new ApiError(
        507,
        "فضای ذخیره‌سازی هاست یا سهمیه دیسک تکمیل شده است؛ فضای دیسک را آزاد کنید.",
        "UPLOAD_STORAGE_FULL",
      );
    }
    if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
      throw new ApiError(
        503,
        "پوشه ذخیره فایل روی هاست قابل نوشتن نیست؛ مجوز پوشه uploads یا مقدار UPLOAD_DIR را بررسی کنید.",
        "UPLOAD_STORAGE_PERMISSION",
      );
    }
    throw new ApiError(
      503,
      "ذخیره فایل روی هاست انجام نشد؛ مسیر ذخیره‌سازی و گزارش خطای سرور را بررسی کنید.",
      "UPLOAD_STORAGE_ERROR",
    );
  }
}

function sniffImage(buf: Buffer): ImageFormat | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return "png";
  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) return "webp";
  return null;
}

function imageExtension(format: ImageFormat): string {
  return format === "jpeg" ? "jpg" : format;
}

/**
 * Load Sharp only when optimizing an image. A standalone deployment built on a
 * different OS/CPU may not contain a compatible native Sharp binary. In that
 * case uploads remain available: validated JPEG/PNG/WebP originals are stored
 * unchanged instead of crashing the entire upload route (including videos).
 */
async function loadSharp(): Promise<SharpFactory | null> {
  try {
    const sharpModule = await import("sharp");
    const defaultExport = (sharpModule as unknown as { default?: SharpFactory }).default;
    return defaultExport ?? (sharpModule as unknown as SharpFactory);
  } catch (error) {
    console.error("[UPLOAD_SHARP_UNAVAILABLE]", error);
    return null;
  }
}

async function readFileBuffer(file: File): Promise<Buffer> {
  try {
    return Buffer.from(await file.arrayBuffer());
  } catch (error) {
    console.error("[UPLOAD_FILE_READ_ERROR]", error);
    throw badRequest("خواندن فایل ارسالی ناموفق بود؛ فایل را دوباره انتخاب کنید.");
  }
}

export async function getUploadLimits() {
  const [imageMaxMB, videoMaxMB] = await Promise.all([
    getUploadLimit("upload.maxSizeMB", DEFAULT_IMAGE_MAX_MB, HARD_IMAGE_MAX_MB),
    getUploadLimit("upload.videoMaxSizeMB", DEFAULT_VIDEO_MAX_MB, HARD_VIDEO_MAX_MB),
  ]);
  return { imageMaxMB, videoMaxMB };
}

/**
 * Validate + optimize + persist an image.
 * Image formats are validated by their binary signatures, not the browser MIME
 * header. Sharp is an optional optimization; original formats remain supported.
 */
export async function saveImage(file: File, _folder = "misc"): Promise<UploadResult> {
  if (!file || typeof file.arrayBuffer !== "function") throw badRequest("فایلی ارسال نشده است");
  if (file.size <= 0) throw badRequest("فایل تصویر خالی است");

  const { imageMaxMB } = await getUploadLimits();
  const maxBytes = imageMaxMB * 1024 * 1024;
  if (file.size > maxBytes) throw badRequest(`حجم تصویر باید کمتر از ${imageMaxMB} مگابایت باشد`);

  const declaredType = (file.type || "").toLowerCase();
  if (declaredType && declaredType !== "application/octet-stream" && !IMAGE_MIME.includes(declaredType as (typeof IMAGE_MIME)[number])) {
    throw badRequest("فرمت تصویر باید JPG، PNG یا WebP باشد");
  }

  const buf = await readFileBuffer(file);
  const format = sniffImage(buf);
  if (!format) throw badRequest("محتوای فایل با تصویر JPG، PNG یا WebP مطابقت ندارد");

  let storedData = buf;
  let storedExtension = imageExtension(format);
  let width = 0;
  let height = 0;

  const sharp = await loadSharp();
  if (sharp) {
    try {
      const optimized = await sharp(buf, { failOn: "error" })
        .rotate()
        .resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer({ resolveWithObject: true });

      storedData = optimized.data;
      storedExtension = "webp";
      width = optimized.info.width;
      height = optimized.info.height;
    } catch (error) {
      // Do not turn a valid upload into HTTP 500 because optional optimization
      // failed. Keep the original image and leave a server-side diagnostic.
      console.error("[UPLOAD_IMAGE_OPTIMIZATION_FALLBACK]", error);
    }
  }

  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const name = `${randomBytes(12).toString("hex")}.${storedExtension}`;
  const fullPath = resolve(UPLOAD_ROOT, ym, name);
  await persistUpload(fullPath, storedData);

  return {
    url: `/api/files/${ym}/${name}`,
    width,
    height,
    size: storedData.length,
  };
}

/** MP4: "ftyp" at offset 4 — WebM/EBML: 1A 45 DF A3 */
function sniffVideo(buf: Buffer): "mp4" | "webm" | null {
  if (buf.length > 12 && buf.subarray(4, 8).toString("latin1") === "ftyp") return "mp4";
  if (buf.length > 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return "webm";
  return null;
}

/** Validate + persist a video without depending on Sharp or transcoding tools. */
export async function saveVideo(file: File, _folder = "videos"): Promise<VideoUploadResult> {
  if (!file || typeof file.arrayBuffer !== "function") throw badRequest("فایلی ارسال نشده است");
  if (file.size < 1024) throw badRequest("فایل ویدیو نامعتبر است");

  const { videoMaxMB } = await getUploadLimits();
  const maxBytes = videoMaxMB * 1024 * 1024;
  if (file.size > maxBytes) throw badRequest(`حجم ویدیو باید کمتر از ${videoMaxMB} مگابایت باشد`);

  const buf = await readFileBuffer(file);
  const kind = sniffVideo(buf);
  if (!kind) throw badRequest("فرمت ویدیو باید MP4 یا WebM باشد (فایل ویدیوی معتبر نیست)");

  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const name = `${randomBytes(12).toString("hex")}.${kind}`;
  const fullPath = resolve(UPLOAD_ROOT, ym, name);
  await persistUpload(fullPath, buf);

  return { url: `/api/files/${ym}/${name}`, size: buf.length, kind };
}

function uploadPathParts(url: string): { month: string; name: string } | null {
  const match = /^\/api\/files\/(\d{4}-\d{2})\/([a-z0-9]+\.(?:webp|jpg|png|mp4|webm))$/i.exec(url);
  return match ? { month: match[1], name: match[2] } : null;
}

function safeUploadPath(url: string): string | null {
  const parts = uploadPathParts(url);
  if (!parts) return null;
  const fullPath = resolve(UPLOAD_ROOT, parts.month, parts.name);
  const pathFromRoot = relative(UPLOAD_ROOT, fullPath);
  const segments = pathFromRoot.split(sep);
  if (
    !pathFromRoot || isAbsolute(pathFromRoot) || pathFromRoot === ".." ||
    pathFromRoot.startsWith(`..${sep}`) || segments.length !== 2 ||
    segments[0] !== parts.month || segments[1] !== parts.name
  ) return null;
  return fullPath;
}

function safeUploadOwnerPath(url: string): string | null {
  const parts = uploadPathParts(url);
  if (!parts) return null;
  const ownerPath = resolve(UPLOAD_OWNER_ROOT, parts.month, `${parts.name}.owner`);
  const pathFromRoot = relative(UPLOAD_OWNER_ROOT, ownerPath);
  const segments = pathFromRoot.split(sep);
  if (
    !pathFromRoot || isAbsolute(pathFromRoot) || pathFromRoot === ".." ||
    pathFromRoot.startsWith(`..${sep}`) || segments.length !== 2 ||
    segments[0] !== parts.month || segments[1] !== `${parts.name}.owner`
  ) return null;
  return ownerPath;
}
/**
 * Store the authenticated uploader beside the media file. The sidecar lives
 * outside the public file route and avoids a schema migration for upload ownership.
 */
export async function registerUploadOwner(url: string, userId: string): Promise<void> {
  if (!userId.trim()) throw badRequest("مالک آپلود معتبر نیست");
  const ownerPath = safeUploadOwnerPath(url);
  if (!ownerPath) throw badRequest("آدرس فایل بارگذاری‌شده معتبر نیست");
  await persistUpload(ownerPath, Buffer.from(userId, "utf8"));
}

/** Legacy assets without sidecar ownership are not treated as owned by arbitrary users. */
export async function isUploadOwner(url: string, userId: string): Promise<boolean> {
  const ownerPath = safeUploadOwnerPath(url);
  if (!ownerPath || !userId.trim()) return false;
  try {
    const owner = (await readFile(ownerPath, "utf8")).trim();
    return owner === userId;
  } catch (error) {
    if (errorCode(error) !== "ENOENT") console.error("[UPLOAD_OWNER_READ_ERROR]", error);
    return false;
  }
}

/** Delete only files below the configured upload root. */
export async function removeUpload(url: string): Promise<boolean> {
  const fullPath = safeUploadPath(url);
  if (!fullPath) return false;
  try {
    await unlink(fullPath);
    const ownerPath = safeUploadOwnerPath(url);
    if (ownerPath) await unlink(ownerPath).catch((error) => {
      if (errorCode(error) !== "ENOENT") console.error("[UPLOAD_OWNER_DELETE_ERROR]", error);
    });
    return true;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    console.error("[UPLOAD_DELETE_ERROR]", error);
    return false;
  }
}
