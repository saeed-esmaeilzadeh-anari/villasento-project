/**
 * Next.js instrumentation — runs once per server process on boot.
 * Starts the messenger-bot background runner (outbox processor + sweeps) and
 * the autonomous SEO Autopilot scheduler, only in the Node.js runtime.
 * Never runs during `next build`.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { registerBotRunner } = await import("@/server/bots/runner");
    registerBotRunner();
  } catch (e) {
    console.error("[INSTRUMENTATION_BOT_RUNNER]", e);
  }
  try {
    // Fully autonomous SEO scheduler: no Cron, no secret, no env var needed.
    // It self-guards against dev/test/build environments and kill-switches.
    const { registerSeoScheduler } = await import("@/server/seo-autopilot/scheduler");
    registerSeoScheduler();
  } catch (e) {
    console.error("[INSTRUMENTATION_SEO_SCHEDULER]", e);
  }
  try {
    // AI Growth Engine scheduler: daily Search Console sync + weekly report.
    // Same guarantees as the SEO scheduler: no Cron, no secret, DB-level
    // lease, production-only, never during build.
    const { registerGrowthScheduler } = await import("@/server/growth/scheduler");
    registerGrowthScheduler();
  } catch (e) {
    console.error("[INSTRUMENTATION_GROWTH_SCHEDULER]", e);
  }
  try {
    // Smart Retargeting scheduler: due scheduled campaigns + builtin seeding
    // + invalid push-subscription sweep (Tehran daily window, admin-configurable).
    const { registerRetargetingScheduler } = await import("@/lib/retargeting/scheduler");
    registerRetargetingScheduler();
  } catch (e) {
    console.error("[INSTRUMENTATION_RETARGETING_SCHEDULER]", e);
  }
  try {
    // Smart Lead CRM queue runner: due approved campaigns + consent-gated
    // outbound processing (quiet hours Asia/Tehran, rate limits, backoff).
    // Real sends additionally require the SUPER_ADMIN realSendEnabled switch.
    const { registerMarketingQueue } = await import("@/server/marketing/scheduler");
    registerMarketingQueue();
  } catch (e) {
    console.error("[INSTRUMENTATION_MARKETING_QUEUE]", e);
  }
}
