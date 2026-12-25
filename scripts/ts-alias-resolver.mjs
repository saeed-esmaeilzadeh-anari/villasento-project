/**
 * Node module-resolution hooks for the SEO Autopilot test suites.
 *
 * The service layer imports application modules through the "@/" alias and
 * depends on "next/server" (NextResponse). esbuild-based suites rewrite those
 * specifiers at bundle time; these hooks give plain `node` the same mapping so
 * the suites run without a bundler on Node 22 (CI, cPanel) and Node 24+.
 *
 * This module is registered with `register("./ts-alias-resolver.mjs", import.meta.url)`
 * from scripts/ts-alias-register.mjs and must stay self-contained: hook threads
 * only receive this file, not the importing module's scope.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");

const TAIL_CANDIDATES = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

const STUB_MAP = new Map([
  ["next/server", path.join(SRC_ROOT, "..", "scripts", "_stubs", "next-server-stub.mjs")],
  ["next/headers", path.join(SRC_ROOT, "..", "scripts", "_stubs", "next-headers-stub.mjs")],
]);

function firstExisting(base) {
  for (const tail of TAIL_CANDIDATES) {
    const candidate = base + tail;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (STUB_MAP.has(specifier)) {
    return { url: pathToFileURL(STUB_MAP.get(specifier)).href, shortCircuit: true };
  }
  if (specifier.startsWith("@/")) {
    const resolvedPath = firstExisting(path.join(SRC_ROOT, specifier.slice(2)));
    if (resolvedPath) {
      return { url: pathToFileURL(resolvedPath).href, shortCircuit: true };
    }
    // Fall through to the default resolver so the failure message stays clear.
  }
  // Extensionless relative imports ("./foo" for ./foo.ts) — Node's
  // type-stripping mode requires explicit extensions, so mirror the "@/"
  // candidate probing for relative specifiers too.
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    try {
      const parentPath = context.parentURL ? new URL(context.parentURL).pathname : pathToFileURL(process.cwd() + path.sep).pathname;
      const parentDir = path.dirname(decodeURIComponent(parentPath).replace(/^\/([A-Za-z]:)/, "$1"));
      const resolvedPath = firstExisting(path.resolve(parentDir, specifier));
      if (resolvedPath) {
        return { url: pathToFileURL(resolvedPath).href, shortCircuit: true };
      }
    } catch {
      // fall through to the default resolver
    }
  }
  return nextResolve(specifier, context);
}
