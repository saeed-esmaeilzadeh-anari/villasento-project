import assert from "node:assert/strict";
import {
  SUPPORT_AGENT_ROLES,
  SUPPORT_AGENT_SEEN_WINDOW_MS,
  isSupportAgentRole,
  resolveSupportAgentPresence,
} from "../src/lib/supportPresence.ts";

const now = Date.parse("2026-11-24T12:00:00.000Z");
const base = {
  role: "AGENT",
  isBlocked: false,
  availabilityStatus: "AVAILABLE",
  lastSeenAt: new Date(now - 25_000),
};

assert.deepEqual(SUPPORT_AGENT_ROLES, ["ADMIN", "SUPER_ADMIN", "AGENT"]);
for (const role of SUPPORT_AGENT_ROLES) assert.equal(isSupportAgentRole(role), true);
for (const role of ["CUSTOMER", "OWNER", null, undefined]) assert.equal(isSupportAgentRole(role), false);

assert.deepEqual(resolveSupportAgentPresence(base, now), { online: true, status: "AVAILABLE" });
assert.deepEqual(
  resolveSupportAgentPresence({ ...base, availabilityStatus: "BUSY" }, now),
  { online: true, status: "BUSY" },
);
assert.deepEqual(
  resolveSupportAgentPresence({ ...base, availabilityStatus: "OFFLINE" }, now),
  { online: false, status: "OFFLINE" },
);
assert.deepEqual(
  resolveSupportAgentPresence({ ...base, isBlocked: true }, now),
  { online: false, status: "OFFLINE" },
);
assert.deepEqual(
  resolveSupportAgentPresence({ ...base, role: "CUSTOMER" }, now),
  { online: false, status: "OFFLINE" },
);
assert.deepEqual(
  resolveSupportAgentPresence({ ...base, lastSeenAt: new Date(now - SUPPORT_AGENT_SEEN_WINDOW_MS - 1) }, now),
  { online: false, status: "OFFLINE" },
);
assert.deepEqual(
  resolveSupportAgentPresence({ ...base, lastSeenAt: new Date(now - SUPPORT_AGENT_SEEN_WINDOW_MS) }, now),
  { online: true, status: "AVAILABLE" },
);
assert.deepEqual(
  resolveSupportAgentPresence({ ...base, lastSeenAt: "not-a-date" }, now),
  { online: false, status: "OFFLINE" },
);
assert.deepEqual(
  resolveSupportAgentPresence({ ...base, lastSeenAt: null }, now),
  { online: false, status: "OFFLINE" },
);
console.log("Support presence tests passed.");
