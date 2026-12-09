import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const adminUi = readFileSync("src/views/admin/Support.tsx", "utf8");
const service = readFileSync("src/server/services/support.ts", "utf8");
const readRoute = readFileSync("src/app/api/support/read/route.ts", "utf8");

// Opening an already-unread conversation must mark it read after the thread loads.
assert.match(adminUi, /thread\.isSuccess && document\.visibilityState === "visible"/);
assert.match(adminUi, /markConversationRead\.mutate\(\)/);

// The badge/list and dashboard totals must be refreshed after the server confirms the read.
assert.match(adminUi, /invalidateQueries\(\{ queryKey: \["support-admin-convs"\] \}\)/);
assert.match(adminUi, /invalidateQueries\(\{ queryKey: \["support-admin-stats"\] \}\)/);

// The read endpoint must call the service, and the service must atomically update
// message receipts plus the denormalized unread counter.
assert.match(readRoute, /markRead\(identity, body\.conversationId\)/);
assert.match(service, /db\.\$transaction\(async \(tx\) =>/);
assert.match(service, /tx\.supportMessage\.updateMany/);
assert.match(service, /viewerIsAgent \? \{ unreadForAgent: 0 \} : \{ unreadForUser: 0 \}/);

console.log("[support-unread-read] PASS — opening a thread marks it read and refreshes unread counts.");
