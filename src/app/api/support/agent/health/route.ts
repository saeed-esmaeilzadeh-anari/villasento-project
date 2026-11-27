import { handler, ok, forbidden, unauthorized } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { db, assertSupportPrismaClient } from "@/lib/db";
import { isSupportAgent, onlineAgents } from "@/server/services/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/support/agent/health
 * Authenticated diagnostic for support staff. It intentionally returns a
 * generic migration hint instead of leaking database internals to the browser.
 */
export const GET = handler(async () => {
  const user = await getCurrentUser();
  if (!user) throw unauthorized("ابتدا وارد حساب کاربری شوید");
  if (!isSupportAgent(user)) throw forbidden("این بخش فقط برای مدیران و کارشناسان پشتیبانی است");

  try {
    // Verify the configured database independently of generated model delegates.
    await db.$queryRaw`SELECT 1`;
    assertSupportPrismaClient();
    const [supportAgentsCount, conversationsCount, messagesCount, agents] = await Promise.all([
      db.supportAgent.count(),
      db.supportConversation.count(),
      db.supportMessage.count(),
      onlineAgents(),
    ]);
    return ok({
      ok: true,
      schemaReady: true,
      currentUser: { role: user.role, isSupportAgent: true },
      supportAgentsCount,
      conversationsCount,
      messagesCount,
      onlineAgentsCount: agents.filter((agent) => agent.online).length,
      currentAgent: agents.find((agent) => agent.id === user.id) ?? null,
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[SUPPORT_HEALTH_SCHEMA_ERROR]", error);
    const dbError = error as { code?: string; message?: string };
    const details = dbError.message ?? "";
    const prismaClientOutdated = dbError.code === "PRISMA_CLIENT_OUTDATED";
    const schemaMissing =
      ["P2021", "P2022"].includes(dbError.code ?? "") ||
      /no such (table|column)|table .* does not exist|column .* does not exist/i.test(details);
    const databaseUnavailable =
      ["P1001", "P1002", "P1003", "P1017", "14"].includes(dbError.code ?? "") ||
      /unable to open database|SQLITE_CANTOPEN|error code 14|database is locked|can't reach database|connection.*closed/i.test(details);

    return ok({
      ok: false,
      schemaReady: schemaMissing ? false : null,
      databaseReachable: !databaseUnavailable,
      currentUser: { role: user.role, isSupportAgent: true },
      code: prismaClientOutdated ? "SUPPORT_PRISMA_CLIENT_OUTDATED" : schemaMissing ? "SUPPORT_SCHEMA_NOT_READY" : databaseUnavailable ? "SUPPORT_DATABASE_UNAVAILABLE" : "SUPPORT_HEALTH_CHECK_FAILED",
      message: prismaClientOutdated
        ? "نسخه Prisma Client در خروجی در حال اجرا قدیمی است یا با schema.prisma فعلی هماهنگ نیست. در ریشه برنامه فعال، npm run db:generate و سپس npm run build را اجرا و کل خروجی Standalone شامل server.js و node_modules را منتشر کنید؛ برای این خطا نیازی به db:push نیست."
        : schemaMissing
        ? "ساختار دیتابیس پشتیبانی باید هنگام راه‌اندازی برنامه به‌صورت خودکار تکمیل شود. برنامه را Restart کنید؛ اگر خطا باقی ماند، لاگ [SUPPORT_SCHEMA_BOOTSTRAP] را بررسی کنید."
        : databaseUnavailable
          ? "اتصال برنامه به دیتابیس Production برقرار نیست. مسیر DATABASE_URL، دسترسی فایل دیتابیس و لاگ Node.js را بررسی کنید."
          : "بررسی سلامت پشتیبانی با خطا مواجه شد. لاگ Node.js را بررسی کنید.",
      checkedAt: new Date().toISOString(),
    });
  }
});
