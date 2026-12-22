import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const schema = read("prisma/schema.prisma");
const bootstrap = read("scripts/production-bootstrap.cjs");
const provider = read("src/server/services/zarinpal.ts");
const service = read("src/server/services/financial.ts");
const walletRoute = read("src/app/api/wallet/route.ts");
const callback = read("src/app/api/payments/zarinpal/callback/route.ts");
const adminRoute = read("src/app/api/admin/finance/route.ts");

for (const model of ["Wallet", "FinancialPayment", "WalletTransaction"]) {
  assert.match(schema, new RegExp("model " + model + " \\{"));
  assert.match(bootstrap, new RegExp('CREATE TABLE IF NOT EXISTS "' + model + '"'));
}
assert.match(provider, /currency: "IRT"/);
assert.match(provider, /code === 100 \|\| code === 101/);
assert.match(service, /status: \{ in: \["PENDING", "PROCESSING"\] \}/);
assert.match(service, /idempotencyKey: `payment:/);
assert.match(service, /balance: \{ gte: input\.amount \}/);
assert.match(service, /status: "ACTIVE"/);
assert.match(walletRoute, /requireUser/);
assert.match(callback, /processZarinPalCallback/);
assert.doesNotMatch(callback, /requireUser/);
assert.match(adminRoute, /requireRole\("ADMIN", "SUPER_ADMIN"\)/);
console.log("Financial integration source guards passed.");
