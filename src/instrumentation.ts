/**
 * Next.js instrumentation — runs once per server process on boot.
 * Starts the messenger-bot background runner (outbox processor + sweeps)
 * only in the Node.js runtime. Never runs during `next build`.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { registerBotRunner } = await import("@/server/bots/runner");
    registerBotRunner();
  } catch (e) {
    console.error("[INSTRUMENTATION_BOT_RUNNER]", e);
  }
}
