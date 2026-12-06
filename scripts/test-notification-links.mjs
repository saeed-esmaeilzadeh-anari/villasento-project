import assert from "node:assert/strict";
import { resolveNotificationRoute } from "../src/lib/notificationLinks.ts";

assert.deepEqual(resolveNotificationRoute("#/account/listings"), {
  kind: "spa",
  href: "/account/listings",
});
assert.deepEqual(resolveNotificationRoute("/account?tab=messages"), {
  kind: "spa",
  href: "/account?tab=messages",
});
assert.deepEqual(resolveNotificationRoute("#/admin/visits"), {
  kind: "spa",
  href: "/admin/visits",
});
assert.deepEqual(resolveNotificationRoute("/host"), {
  kind: "page",
  href: "/host/stays",
});
assert.deepEqual(resolveNotificationRoute("/#/host"), {
  kind: "page",
  href: "/host/stays",
});
assert.deepEqual(resolveNotificationRoute("/host/stays?tab=bookings"), {
  kind: "page",
  href: "/host/stays?tab=bookings",
});
assert.deepEqual(resolveNotificationRoute("/host/bookings"), {
  kind: "page",
  href: "/host/stays?tab=bookings",
});
assert.deepEqual(resolveNotificationRoute("#/host/bookings"), {
  kind: "page",
  href: "/host/stays?tab=bookings",
});
assert.deepEqual(resolveNotificationRoute("/property/example-villa"), {
  kind: "page",
  href: "/property/example-villa",
});
assert.equal(resolveNotificationRoute("https://example.com/phishing"), null);
assert.equal(resolveNotificationRoute("//example.com/phishing"), null);
assert.equal(resolveNotificationRoute("javascript:alert(1)"), null);
assert.equal(resolveNotificationRoute(null), null);

console.log("Notification route tests passed.");
