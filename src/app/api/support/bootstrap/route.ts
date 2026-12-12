import { handler, ok } from "@/server/http";
import { getCurrentUser } from "@/server/session";
import { resolveIdentity, bootstrap, isSupportAgent } from "@/server/services/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/support/bootstrap — widget init: identity, unread badge, agents online */
export const GET = handler(async () => {
  const user = await getCurrentUser();
  if (user && isSupportAgent(user)) {
    return ok({
      identity: {
        kind: "user" as const,
        id: user.id,
        fullName: user.fullName,
        avatarUrl: user.avatarUrl,
        role: user.role,
      },
      unreadCount: 0,
      openConversationId: null,
      agents: [],
    });
  }
  const identity = await resolveIdentity(user);
  return ok(await bootstrap(identity));
});
