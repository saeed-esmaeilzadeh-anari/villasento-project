#!/usr/bin/env node
/**
 * Version-tolerant launcher for the TypeScript test suites.
 *
 * Node 22.x needs `--experimental-strip-types` (+ `--experimental-default-type=module`
 * on early 22.x releases). Node >= 23.6 performs type stripping natively and no
 * longer accepts the old default-type flag, so flags are added per major version.
 * Every suite also registers scripts/ts-alias-resolver.mjs so "@/" and
 * "next/server" resolve the same way esbuild-based suites rewrite them.
 *
 * Usage: node scripts/run-ts-test.mjs <suite.mjs> [extra args...]
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [major] = process.versions.node.split(".").map(Number);
const entry = path.resolve(process.argv[2]);
if (!entry) {
  console.error("Usage: node scripts/run-ts-test.mjs <suite.mjs>");
  process.exit(2);
}

const flags = [];
if (major < 23) flags.push("--experimental-strip-types");
if (major === 22) flags.push("--experimental-default-type=module");
// --import needs a valid module specifier: on Windows a bare absolute path
// ("D:\…") is parsed as a URL with protocol "d:" and fails; pass a file URL.
flags.push("--import", pathToFileURL(path.resolve("scripts/ts-alias-register.mjs")).href);

const result = spawnSync(process.execPath, [...flags, entry, ...process.argv.slice(3)], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
