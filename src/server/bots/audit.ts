import { db } from "@/lib/db";

/**
 * Bot-specific audit trail (BotAuditLog): operations executed through the
 * bots and bot administration, plus critical system errors surfaced by
 * /errors. Never throws into the calling flow.
 */
export async function botAudit(opts: {
  actorUserId?: string | null;
  provider?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  meta?: unknown;
}) {
  try {
    await db.botAuditLog.create({
      data: {
        actorUserId: opts.actorUserId ?? null,
        provider: opts.provider ?? null,
        action: opts.action,
        entity: opts.entity,
        entityId: opts.entityId ?? null,
        meta: opts.meta == null ? null : JSON.stringify(opts.meta),
      },
    });
  } catch (e) {
    console.error("[BOT_AUDIT_WRITE_FAILED]", e);
  }
}
