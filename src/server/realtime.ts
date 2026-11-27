/**
 * Real-time hub for the Villasento online support messenger.
 *
 * Architecture note (production-ready choice):
 * - The site is deployed as a single Next.js standalone process behind Caddy
 *   (cPanel). SSE over plain HTTP works through that chain without a separate
 *   service or port, so the messenger uses Server-Sent Events for pushes and
 *   plain POST endpoints for sends. This avoids heavy polling while staying
 *   compatible with the current infrastructure. A socket.io gateway can be
 *   attached later through the documented `?XTransformPort=` Caddy mechanism
 *   without changing service code (only this hub).
 * - SQLite + single process = in-memory registry is the source of truth for
 *   "currently connected"; durable agent presence lives in the SupportAgent
 *   table (heartbeat + lastSeenAt) so status survives restarts.
 */

export type HubEvent =
  | { name: "hello"; data: unknown }
  | { name: "message"; data: unknown }
  | { name: "conversation"; data: unknown }
  | { name: "typing"; data: unknown }
  | { name: "read"; data: unknown }
  | { name: "presence"; data: unknown }
  | { name: "notification"; data: unknown };

type Client = {
  id: string;
  /** "u:<userId>" for logged-in users/agents, "g:<guestToken>" for guests */
  key: string;
  userId: string | null;
  guestToken: string | null;
  /** user has support-agent powers (ADMIN / SUPER_ADMIN / AGENT) */
  isAgent: boolean;
  send: (event: HubEvent) => void;
  connectedAt: number;
};

const HEARTBEAT_MS = 25_000;
const AGENT_SEEN_WINDOW_MS = 90_000;

const globalForHub = globalThis as unknown as {
  __supportHub: {
    clients: Map<string, Client>;
    seq: number;
    heartbeat: ReturnType<typeof setInterval> | null;
    lastPresenceSnapshot: string;
    // transient typing state: `${conversationId}:${senderType}` -> timestamp
    typing: Map<string, number>;
  } | undefined;
};

function hub() {
  if (!globalForHub.__supportHub) {
    globalForHub.__supportHub = {
      clients: new Map(),
      seq: 0,
      heartbeat: null,
      lastPresenceSnapshot: "",
      typing: new Map(),
    };
  }
  return globalForHub.__supportHub;
}

function stopHeartbeatIfIdle() {
  const h = hub();
  if (h.clients.size > 0 || !h.heartbeat) return;
  clearInterval(h.heartbeat);
  h.heartbeat = null;
  h.typing.clear();
}

function ensureHeartbeat() {
  const h = hub();
  if (h.heartbeat) return;
  h.heartbeat = setInterval(() => {
    const ping: HubEvent = { name: "hello", data: { ping: Date.now() } };
    for (const [id, client] of h.clients) {
      try {
        client.send(ping);
      } catch {
        h.clients.delete(id);
      }
    }
    const now = Date.now();
    for (const [k, ts] of h.typing) {
      if (now - ts > 10_000) h.typing.delete(k);
    }
    stopHeartbeatIfIdle();
  }, HEARTBEAT_MS);
  // never keep the process alive just for pings
  if (typeof h.heartbeat === "object" && "unref" in (h.heartbeat as object)) {
    (h.heartbeat as { unref: () => void }).unref();
  }
}

function encode(event: HubEvent): string {
  return `event: ${event.name}\ndata: ${JSON.stringify(event.data ?? null)}\n\n`;
}

export function addClient(input: {
  userId: string | null;
  guestToken: string | null;
  isAgent: boolean;
  send: (event: HubEvent) => void;
}): { id: string; remove: () => void } {
  const h = hub();
  const key = input.userId ? `u:${input.userId}` : `g:${input.guestToken ?? "anon"}`;
  const id = `${key}#${++h.seq}#${Date.now()}`;
  const client: Client = { id, key, ...input, connectedAt: Date.now() };
  h.clients.set(id, client);
  ensureHeartbeat();
  return {
    id,
    remove: () => {
      removeClient(id);
    },
  };
}

export function removeClient(id: string) {
  hub().clients.delete(id);
  stopHeartbeatIfIdle();
}

function pushTo(client: Client, event: HubEvent) {
  try {
    client.send(event);
  } catch {
    removeClient(client.id);
  }
}

/** Push to every connection of one user (all tabs / devices). */
export function pushToUser(userId: string, event: HubEvent) {
  const key = `u:${userId}`;
  for (const client of hub().clients.values()) {
    if (client.key === key) pushTo(client, event);
  }
}

/** Push to every connection of a guest session. */
export function pushToGuest(guestToken: string, event: HubEvent) {
  const key = `g:${guestToken}`;
  for (const client of hub().clients.values()) {
    if (client.key === key) pushTo(client, event);
  }
}

/** Push to all connected support agents. */
export function pushToAgents(event: HubEvent) {
  for (const client of hub().clients.values()) {
    if (client.isAgent) pushTo(client, event);
  }
}

export function pushToUserAndAgents(userId: string | null, guestToken: string | null, event: HubEvent) {
  if (userId) pushToUser(userId, event);
  else if (guestToken) pushToGuest(guestToken, event);
  pushToAgents(event);
}

/** Distinct connected agent user ids. */
export function connectedAgentUserIds(): string[] {
  const set = new Set<string>();
  for (const client of hub().clients.values()) {
    if (client.isAgent && client.userId) set.add(client.userId);
  }
  return [...set];
}

/** True when the recipient side currently has at least one live SSE client. */
export function hasConnectionFor(userId: string | null, guestToken: string | null): boolean {
  const key = userId ? `u:${userId}` : guestToken ? `g:${guestToken}` : null;
  if (!key) return false;
  for (const client of hub().clients.values()) {
    if (client.key === key) return true;
  }
  return false;
}

/** Distinct connected visitor identities (guests + logged-in non-agents). */
export function connectedVisitorCount(): number {
  const seen = new Set<string>();
  for (const client of hub().clients.values()) {
    if (!client.isAgent) seen.add(client.key);
  }
  return seen.size;
}

export function setTypingState(conversationId: string, senderType: string, isTyping: boolean) {
  const k = `${conversationId}:${senderType}`;
  if (isTyping) hub().typing.set(k, Date.now());
  else hub().typing.delete(k);
}

export function typingIn(conversationId: string, exceptSenderType: string): string | null {
  const now = Date.now();
  for (const [k, ts] of hub().typing) {
    if (!k.startsWith(`${conversationId}:`)) continue;
    const senderType = k.slice(conversationId.length + 1);
    if (senderType !== exceptSenderType && now - ts <= 6_000) return senderType;
  }
  return null;
}

/**
 * Broadcast agent presence to everyone when the snapshot changed.
 * Returns true if a change was pushed.
 */
export function broadcastPresenceIfChanged(
  agents: { id: string; name: string | null; avatarUrl: string | null; status: string; online: boolean }[],
): boolean {
  const snapshot = agents.map((a) => `${a.id}:${a.status}:${a.online ? 1 : 0}`).sort().join("|");
  const h = hub();
  if (snapshot === h.lastPresenceSnapshot) return false;
  h.lastPresenceSnapshot = snapshot;
  const event: HubEvent = { name: "presence", data: { agents } };
  for (const client of h.clients.values()) pushTo(client, event);
  return true;
}

export function forcePresenceBroadcast() {
  hub().lastPresenceSnapshot = "";
}

export const AGENT_SEEN_WINDOW_MS_CONST = AGENT_SEEN_WINDOW_MS;
