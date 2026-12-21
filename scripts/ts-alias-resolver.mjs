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
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {
    // Extensionless relative TypeScript imports (e.g. `./supportPrismaGuard`
    // inside src/lib/db.ts) — plain-node ESM requires an extension, so try the
    // same TAIL_CANDIDATES that the "@/ branch" uses. Purely additive: relative
    // specifiers that already resolve (with extension, or in .mjs files) hit
    // their existing candidates first and behave exactly as before.
    const parentDir = path.dirname(fileURLToPath(context.parentURL));
    const resolvedPath = firstExisting(path.resolve(parentDir, specifier));
    if (resolvedPath) {
      return { url: pathToFileURL(resolvedPath).href, shortCircuit: true };
    }
  }
  return nextResolve(specifier, context);
}
