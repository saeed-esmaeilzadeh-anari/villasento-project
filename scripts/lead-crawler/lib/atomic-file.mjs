/**
 * Cross-platform atomic text/JSON writer.
 *
 * A per-path promise queue prevents concurrent writers in the same Node
 * process from replacing the same manifest simultaneously. Short retries
 * absorb transient Windows EPERM/EACCES/EBUSY locks (Defender/indexers/readers).
 */
import path from "node:path";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile, rename, unlink } from "node:fs/promises";

const queues = new Map();
const RETRYABLE_CODES = new Set(["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"]);

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorCode(error) {
  return error && typeof error === "object" ? error.code : undefined;
}

export function writeTextAtomic(filePath, text, options = {}) {
  const absolutePath = path.resolve(filePath);
  const previous = queues.get(absolutePath) || Promise.resolve();

  const task = previous.catch(() => undefined).then(async () => {
    const directory = path.dirname(absolutePath);
    await (options.mkdirFn || mkdir)(directory, { recursive: true });

    const suffix = randomBytes(8).toString("hex");
    const temporaryPath = `${absolutePath}.${process.pid}.${suffix}.tmp`;
    const write = options.writeFileFn || writeFile;
    const move = options.renameFn || rename;
    const remove = options.unlinkFn || unlink;
    const wait = options.delayFn || delay;
    const retries = Number.isInteger(options.retries) ? Math.max(0, options.retries) : 7;
    const baseDelayMs = Number.isFinite(options.retryDelayMs) ? Math.max(0, options.retryDelayMs) : 35;
    const fallbackDirectWrite = options.fallbackDirectWrite ?? process.platform === "win32";

    const serialized = String(text);
    try {
      await write(temporaryPath, serialized, { encoding: "utf8", flag: "wx" });

      let lastRenameError;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          await move(temporaryPath, absolutePath);
          return;
        } catch (error) {
          lastRenameError = error;
          if (!RETRYABLE_CODES.has(errorCode(error)) || attempt === retries) break;
          const backoff = Math.min(baseDelayMs * (2 ** attempt), 500);
          await wait(backoff);
        }
      }

      // On Windows a transient handle can block rename even after retries.
      // A direct overwrite is a last-resort recovery path; never delete the
      // previous manifest first, so a failed fallback does not erase it.
      if (fallbackDirectWrite && RETRYABLE_CODES.has(errorCode(lastRenameError))) {
        try {
          await write(absolutePath, serialized, { encoding: "utf8", flag: "w" });
          return;
        } catch (fallbackError) {
          const message = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
          const wrapped = new Error(`ذخیره فایل پس از ${retries + 1} تلاش ناموفق بود: ${message}`);
          wrapped.cause = fallbackError;
          wrapped.code = errorCode(fallbackError) || errorCode(lastRenameError);
          throw wrapped;
        }
      }

      throw lastRenameError;
    } finally {
      await remove(temporaryPath).catch((error) => {
        if (errorCode(error) !== "ENOENT") {
          // A leftover uniquely named temp file is harmless; do not mask the
          // primary write/rename error with a cleanup error.
        }
      });
    }
  });

  queues.set(absolutePath, task);
  return task.finally(() => {
    if (queues.get(absolutePath) === task) queues.delete(absolutePath);
  });
}

export function writeJsonAtomic(filePath, value, options = {}) {
  return writeTextAtomic(filePath, JSON.stringify(value, null, 2), options);
}
