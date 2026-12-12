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

assert.equal((service.match(/assertVisitorIdentity\\(identity\\);/g) ?? []).length, 3,
  "bootstrap, visitor conversation listing and conversation creation must reject operator identities");
assert.match(service, /canAccessSupportConversation\\(identity\\.user\\.role, identity\\.user\\.id, conv\\)/);
assert.match(service, /const notSelfOwned = \\{ OR: \\[\\{ userId: null \\}, \\{ userId: \\{ not: user\\.id \\} \\}\\] \\}/);
assert.match(service, /conditions\\.push\\(\\{/,
  "search filters must be ANDed with the existing agent authorization scope");
assert.match(service, /agentScope\\(identity\\.user\\)\\.where/,
  "operator delivery receipts must use the operator's assigned/admin scope");
assert.match(service, /conv\\.userId === user\\.id/,
  "management actions must reject legacy self-owned conversations");

assert.match(bootstrapRoute, /if \\(user && isSupportAgent\\(user\\)\\)/);
assert.match(conversationsRoute, /createConversation\\(identity, body\\)/);
assert.match(conversationsRoute, /listConversations\\(identity\\)/);
assert.match(messagesRoute, /getThread\\(identity, conversationId/);
assert.match(messagesRoute, /sendMessage\\(identity, body\\)/);
assert.doesNotMatch(messagesRoute, /senderType|senderId/,
  "the client must not choose the persisted message sender identity");
assert.match(agentRoute, /agentConversations\\(user/);
assert.match(widget, /const \\[visitorAllowed, setVisitorAllowed\\]/);
assert.match(widget, /\\[\"CUSTOMER\", \"OWNER\"\\]\\.includes\\(b\\.identity\\.role\\)/);
assert.match(widget, /if \\(!mounted \\|\\| !visitorAllowed\\) return null;/);

console.log("[support-role-separation] PASS — role matrix and server/UI guard regressions.");
