import assert from "node:assert/strict";
import { resolveInternalRoute } from "../src/lib/internalRoutes.ts";

const cases = [
  ["/search", { kind: "spa", href: "/search" }],
  ["#/search?q=ویلا", { kind: "spa", href: "/search?q=%D9%88%DB%8C%D9%84%D8%A7" }],
  ["/account?tab=messages", { kind: "spa", href: "/account?tab=messages" }],
  ["/new-listing", { kind: "spa", href: "/new-listing" }],
  ["/property/abc123", { kind: "page", href: "/property/abc123" }],
  ["/property/abc123/share", { kind: "page", href: "/property/abc123/share" }],
  ["/article/a-title", { kind: "page", href: "/article/a-title" }],
  ["/articles", { kind: "page", href: "/articles" }],
  ["/page/about-us", { kind: "page", href: "/page/about-us" }],
  ["/city/mashhad", { kind: "page", href: "/city/mashhad" }],
  ["/region/santoo-road", { kind: "page", href: "/region/santoo-road" }],
  ["/l/buy-villa-mashhad", { kind: "page", href: "/l/buy-villa-mashhad" }],
  ["/agents/agent-one", { kind: "page", href: "/agents/agent-one" }],
  ["/host", { kind: "page", href: "/host/stays" }],
  ["/#/host", { kind: "page", href: "/host/stays" }],
  ["/stay", { kind: "page", href: "/stay" }],
  ["/stay/VS123", { kind: "page", href: "/stay/VS123" }],
  ["/host/bookings", { kind: "page", href: "/host/stays?tab=bookings" }],
  ["#/host/bookings", { kind: "page", href: "/host/stays?tab=bookings" }],
  ["/agent/agent-one", { kind: "page", href: "/agents/agent-one" }],
];
for (const [input, expected] of cases) {
  assert.deepEqual(resolveInternalRoute(input), expected, `route: ${input}`);
}
for (const unsafe of [
  "https://example.com/phishing",
  "//example.com/phishing",
  "javascript:alert(1)",
  "https://vilasento.ir.evil.test/",
  "/\\\\evil.test",
  null,
  "",
]) {
  assert.equal(resolveInternalRoute(unsafe), null, `unsafe route: ${unsafe}`);
}
console.log(`${cases.length} internal route cases and 7 unsafe URL cases passed.`);
