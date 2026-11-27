/**
 * Run the additive SQLite compatibility check before this Next server instance
 * accepts requests, preventing support APIs from repeatedly returning 500.
 *
 * A failed DB check is logged without preventing public/static pages from loading.
 * The normal API handlers still report database errors; the startup hook never
 * creates an empty SQLite file because db.ts validates existence first.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  try {
    const { ensureApplicationDatabaseReady } = await import("./src/lib/db");
    await ensureApplicationDatabaseReady();
    console.info("[DATABASE_BOOTSTRAP] Database and support schema are ready.");
  } catch (error) {
    console.error("[DATABASE_BOOTSTRAP_FAILED] The app will start without the support database bootstrap.", error);
  }
}
