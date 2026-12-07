import assert from "node:assert/strict";
import { resolveMapLibreRuntime } from "../src/lib/maps/maplibre-runtime.ts";
import { getNeshanMapKey } from "../src/lib/maps/neshan-config.ts";

class FakeMap {}
class FakeMarker {}
class FakePopup {}

const defaultRuntime = { Map: FakeMap, Marker: FakeMarker, Popup: FakePopup };
const moduleNamespace = {
  default: defaultRuntime,
  // Simulate an SDK module that exposes Map as a named export but keeps
  // Marker/Popup on its default MapLibre namespace.
  Map: FakeMap,
};

assert.equal(resolveMapLibreRuntime(moduleNamespace), defaultRuntime);
assert.equal(resolveMapLibreRuntime(defaultRuntime), defaultRuntime);
assert.throws(
  () => resolveMapLibreRuntime({ default: { Map: FakeMap, Popup: FakePopup } }),
  /Map, Marker and Popup/
);

console.log("PASS: Neshan SDK default export resolves a complete MapLibre runtime.");

assert.equal(getNeshanMapKey({ NESHAN_MAP_WEB_KEY: "  web.runtime-key  " }), "web.runtime-key");
assert.equal(getNeshanMapKey({ NEXT_PUBLIC_NESHAN_MAP_KEY: "web.legacy-key" }), "web.legacy-key");
assert.equal(getNeshanMapKey({}), "");

console.log("PASS: Neshan map key is resolved from runtime environment with legacy compatibility.");
