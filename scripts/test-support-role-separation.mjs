import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SUPPORT_AGENT_ROLES,
  SUPPORT_VISITOR_ROLES,
  isSupportAgentRole,
  isSupportVisitorRole,
  canAccessSupportConversation,
} from "../src/lib/supportPresence.ts";

// Real role policy matrix: visitors only access their own threads; operators
// access customer threads only within their assignment scope.
assert.deepEqual(SUPPORT_VISITOR_ROLES, ["CUSTOMER", "OWNER"]);
assert.deepEqual(SUPPORT_AGENT_ROLES, ["ADMIN", "SUPER_ADMIN", "AGENT"]);
for (const role of SUPPORT_VISITOR_ROLES) assert.equal(isSupportVisitorRole(role), true);
for (const role of SUPPORT_AGENT_ROLES) {
  assert.equal(isSupportAgentRole(role), true);
  assert.equal(isSupportVisitorRole(role), false);
}
for (const role of ["UNKNOWN", null, undefined]) {
  assert.equal(isSupportVisitorRole(role), false);
  assert.equal(isSupportAgentRole(role), false);
}

const customerThread = { userId: "customer-1", assignedAgentId: "agent-1" };
const guestThread = { userId: null, assignedAgentId: null };
const anotherCustomerThread = { userId: "customer-2", assignedAgentId: null };
const assignedElsewhere = { userId: "customer-3", assignedAgentId: "agent-2" };
const legacySelfThread = { userId: "agent-1", assignedAgentId: null };

assert.equal(canAccessSupportConversation("CUSTOMER", "customer-1", customerThread), true);
assert.equal(canAccessSupportConversation("OWNER", "customer-1", customerThread), true);
assert.equal(canAccessSupportConversation("CUSTOMER", "customer-1", anotherCustomerThread), false);
assert.equal(canAccessSupportConversation("OWNER", "customer-2", customerThread), false);

assert.equal(canAccessSupportConversation("AGENT", "agent-1", customerThread), true);
assert.equal(canAccessSupportConversation("AGENT", "agent-1", guestThread), true);
assert.equal(canAccessSupportConversation("AGENT", "agent-1", assignedElsewhere), false);
assert.equal(canAccessSupportConversation("AGENT", "agent-1", legacySelfThread), false);
assert.equal(canAccessSupportConversation("ADMIN", "admin-1", customerThread), true);
assert.equal(canAccessSupportConversation("SUPER_ADMIN", "root-1", guestThread), true);
assert.equal(canAccessSupportConversation("ADMIN", "admin-1", { userId: "admin-1", assignedAgentId: null }), false);

// Regression checks that the policy is enforced at service/API boundaries,
// not only by hiding the floating widget.
const service = readFileSync("src/server/services/support.ts", "utf8");
const bootstrapRoute = readFileSync("src/app/api/support/bootstrap/route.ts", "utf8");
const conversationsRoute = readFileSync("src/app/api/support/conversations/route.ts", "utf8");
const messagesRoute = readFileSync("src/app/api/support/messages/route.ts", "utf8");
const widget = readFileSync("src/components/site/support/SupportWidget.tsx", "utf8");
const agentRoute = readFileSync("src/app/api/support/agent/conversations/route.ts", "utf8");

assert.equal(service.split("assertVisitorIdentity(identity);").length - 1, 3,
  "bootstrap, visitor conversation listing and conversation creation must reject operator identities");
assert.ok(service.includes("canAccessSupportConversation(identity.user.role, identity.user.id, conv)"));
assert.ok(service.includes("const notSelfOwned = { OR: [{ userId: null }, { userId: { not: user.id } }] };"));
assert.ok(service.includes("conditions.push({"),
  "search filters must be ANDed with the existing agent authorization scope");
assert.ok(service.includes("agentScope(identity.user).where"),
  "operator delivery receipts must use the operator's assigned/admin scope");
assert.ok(service.includes("conv.userId === user.id"),
  "management actions must reject legacy self-owned conversations");

assert.ok(bootstrapRoute.includes("if (user && isSupportAgent(user))"));
assert.ok(conversationsRoute.includes("createConversation(identity, body)"));
assert.ok(conversationsRoute.includes("listConversations(identity)"));
assert.ok(messagesRoute.includes("getThread(identity, conversationId"));
assert.ok(messagesRoute.includes("sendMessage(identity, body)"));
assert.ok(!messagesRoute.includes("senderType") && !messagesRoute.includes("senderId"),
  "the client must not choose the persisted message sender identity");
assert.ok(agentRoute.includes("agentConversations(user"));
assert.ok(widget.includes("const [visitorAllowed, setVisitorAllowed]"));
assert.ok(widget.includes('["CUSTOMER", "OWNER"].includes(b.identity.role)'));
assert.ok(widget.includes("if (!mounted || !visitorAllowed) return null;"));

console.log("[support-role-separation] PASS — role matrix and server/UI guard regressions.");
