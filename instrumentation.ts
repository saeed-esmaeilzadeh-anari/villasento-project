/**
 * Run the additive SQLite compatibility check before this Next server instance
 * accepts requests, preventing support APIs from repeatedly returning 500.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { ensureApplicationDatabaseReady } = await import("./src/lib/db");
  await ensureApplicationDatabaseReady();

  console.info("[DATABASE_BOOTSTRAP] Database and support schema are ready.");
}
