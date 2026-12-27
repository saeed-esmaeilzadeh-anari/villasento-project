import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, rename } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeTextAtomic, writeJsonAtomic } from "./lib/atomic-file.mjs";

const root = await mkdtemp(path.join(os.tmpdir(), "villasento-atomic-file-"));
const target = path.join(root, "run.json");

try {
  // Transient Windows-style rename locks must be retried.
  let attempts = 0;
  await writeTextAtomic(target, JSON.stringify({ phase: "retry-ok" }), {
    retries: 4,
    retryDelayMs: 0,
    delayFn: async () => {},
    renameFn: async (from, to) => {
      attempts += 1;
      if (attempts <= 2) {
        const error = new Error("simulated Windows rename lock");
        error.code = "EPERM";
        throw error;
      }
      return rename(from, to);
    },
  });
  assert.equal(attempts, 3);
  assert.deepEqual(JSON.parse(await readFile(target, "utf8")), { phase: "retry-ok" });

  // Concurrent writes to the same manifest path are serialized and never
  // produce a truncated or interleaved JSON document.
  await Promise.all(Array.from({ length: 40 }, (_, index) =>
    writeJsonAtomic(target, { sequence: index, status: "running", progress: { processed: index } })
  ));
  const final = JSON.parse(await readFile(target, "utf8"));
  assert.deepEqual(final, { sequence: 39, status: "running", progress: { processed: 39 } });

  // Last-resort Windows fallback writes the payload if rename remains EPERM.
  await writeTextAtomic(target, JSON.stringify({ phase: "fallback-ok" }), {
    retries: 1,
    retryDelayMs: 0,
    delayFn: async () => {},
    fallbackDirectWrite: true,
    renameFn: async () => {
      const error = new Error("persistent simulated rename lock");
      error.code = "EPERM";
      throw error;
    },
  });
  assert.deepEqual(JSON.parse(await readFile(target, "utf8")), { phase: "fallback-ok" });

  const leftovers = (await readdir(root)).filter((name) => name.endsWith(".tmp"));
  assert.deepEqual(leftovers, [], "temporary files are cleaned up after writes");

  console.log("✅ Atomic manifest writer tests passed (EPERM retry, concurrent writers, Windows fallback, cleanup).");
} finally {
  await rm(root, { recursive: true, force: true });
}
