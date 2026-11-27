/**
 * VillaSento server instrumentation (runs once on every production boot).
 *
 * Aligns the SQLite schema additively with the deployed schema BEFORE the
 * first request is served, so a prebuilt standalone bundle works on hosts
 * where nothing can be installed (no npm, no Prisma CLI, no db:push).
 *
 * - Production only (`next dev` is untouched).
 * - Never throws: a failed sync is logged, the server still boots and the
 *   support health endpoint reports the database state.
 * - Disable with VILASENTO_DB_SYNC=off.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV === "development") return;
  if (process.env.VILASENTO_DB_SYNC === "off") return;

  try {
    const { runRuntimeDbSync } = await import("../scripts/runtime-db-sync.mjs");
    const result = await runRuntimeDbSync({ trigger: "server-startup" });
    if (result.status === "error" || result.status === "partial") {
      console.error(
        "[VILASENTO_DB_SYNC] Finished with problems — see logs above. " +
        "The server is running, but some schema changes may still be pending."
      );
    }
  } catch (error) {
    console.error(
      "[VILASENTO_DB_SYNC] Unexpected failure during startup sync:",
      error instanceof Error ? error.message : error
    );
  }
}
