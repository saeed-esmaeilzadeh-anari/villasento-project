import { handler, ok, forbidden, unauthorized } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { db } from "@/lib/db";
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
    return ok({
      ok: false,
      schemaReady: false,
      currentUser: { role: user.role, isSupportAgent: true },
      code: "SUPPORT_SCHEMA_NOT_READY",
      message: "جداول سیستم پشتیبانی در دیتابیس متصل به Production آماده نیستند. پس از تهیه نسخه پشتیبان، دستور npm run db:push را با همان DATABASE_URL برنامه اجرا کنید و سپس Node.js را Restart کنید.",
      checkedAt: new Date().toISOString(),
    });
  }
});
