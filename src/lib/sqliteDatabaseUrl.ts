import path from "node:path";

export type SqliteUrlOptions = {
  /** Directory containing prisma/schema.prisma. */
  schemaDirectory?: string;
};

/**
 * Prisma resolves relative SQLite URLs from the Prisma schema directory.
 * Resolve them to an absolute file URL so the standalone runtime does not
 * resolve the database under .next/standalone or node_modules.
 */
export function normalizeSqliteDatabaseUrl(
  value: string | undefined,
  options: SqliteUrlOptions = {},
): string | undefined {
  if (!value || !value.startsWith("file:")) return value;

  const raw = value.slice("file:".length);
  const suffixIndex = raw.search(/[?#]/);
  const rawPath = suffixIndex >= 0 ? raw.slice(0, suffixIndex) : raw;
  const suffix = suffixIndex >= 0 ? raw.slice(suffixIndex) : "";
  if (!rawPath || rawPath === ":memory:" || rawPath === ":memory") return value;

  let decodedPath = rawPath;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    // Retain a valid path containing a literal percent sign.
  }

  const isAbsolute = path.isAbsolute(decodedPath) || path.win32.isAbsolute(decodedPath);
  const absolutePath = isAbsolute
    ? decodedPath
    : path.resolve(
        options.schemaDirectory ?? path.resolve(process.cwd(), "prisma"),
        decodedPath,
      );

  return "file:" + absolutePath.replace(/\\/g, "/") + suffix;
}

/** Returns the filesystem path for a file-backed SQLite URL, or null for memory URLs. */
export function sqliteDatabaseFilePath(value: string | undefined): string | null {
  if (!value || !value.startsWith("file:")) return null;

  const raw = value.slice("file:".length);
  const suffixIndex = raw.search(/[?#]/);
  let filePath = suffixIndex >= 0 ? raw.slice(0, suffixIndex) : raw;
  if (!filePath || filePath === ":memory:" || filePath === ":memory") return null;

  try {
    filePath = decodeURIComponent(filePath);
  } catch {
    // Retain the original path if it contains a literal percent sign.
  }
  return filePath;
}
