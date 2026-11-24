export const SUPPORT_AGENT_ROLES = ["ADMIN", "SUPER_ADMIN", "AGENT"] as const;
export const SUPPORT_AGENT_SEEN_WINDOW_MS = 90_000;

export type SupportAgentAvailability = "AVAILABLE" | "BUSY" | "OFFLINE";
export type SupportAgentPresenceStatus = SupportAgentAvailability;

export type SupportAgentPresenceInput = {
  role: string;
  isBlocked: boolean;
  availabilityStatus: string;
  lastSeenAt: Date | string | number | null | undefined;
};

export type SupportAgentPresence = {
  online: boolean;
  status: SupportAgentPresenceStatus;
};

export function isSupportAgentRole(role: unknown): role is (typeof SUPPORT_AGENT_ROLES)[number] {
  return typeof role === "string" && (SUPPORT_AGENT_ROLES as readonly string[]).includes(role);
}

/**
 * Derive availability only from a recent, persisted heartbeat and explicit
 * availability. An in-memory SSE connection alone is not sufficient: stale
 * sockets can survive proxy disconnects on shared hosting.
 */
export function resolveSupportAgentPresence(
  input: SupportAgentPresenceInput,
  now = Date.now(),
): SupportAgentPresence {
  if (input.isBlocked || !isSupportAgentRole(input.role) || input.availabilityStatus === "OFFLINE") {
    return { online: false, status: "OFFLINE" };
  }

  const lastSeen = input.lastSeenAt instanceof Date
    ? input.lastSeenAt.getTime()
    : typeof input.lastSeenAt === "number"
      ? input.lastSeenAt
      : typeof input.lastSeenAt === "string"
        ? new Date(input.lastSeenAt).getTime()
        : Number.NaN;

  const age = now - lastSeen;
  const isFresh = Number.isFinite(lastSeen) && age >= -30_000 && age <= SUPPORT_AGENT_SEEN_WINDOW_MS;
  if (!isFresh) return { online: false, status: "OFFLINE" };

  return input.availabilityStatus === "BUSY"
    ? { online: true, status: "BUSY" }
    : { online: true, status: "AVAILABLE" };
}
