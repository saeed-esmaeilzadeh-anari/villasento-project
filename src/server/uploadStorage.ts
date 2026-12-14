import { resolve } from "node:path";

/**
 * Persistent upload directory shared by the upload and file-serving routes.
 * Set UPLOAD_DIR to an absolute writable path on hosts where process.cwd()
 * changes between build and runtime (for example cPanel/standalone installs).
 */
export const UPLOAD_ROOT = resolve(process.env.UPLOAD_DIR?.trim() || "uploads");

/** Private ownership metadata is stored outside the publicly served upload root. */
export const UPLOAD_OWNER_ROOT = resolve(process.env.UPLOAD_OWNER_DIR?.trim() || `${UPLOAD_ROOT}-private/owners`);
