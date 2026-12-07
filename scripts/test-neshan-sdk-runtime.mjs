import assert from "node:assert/strict";
import { resolveMapLibreRuntime } from "../src/lib/maps/maplibre-runtime.ts";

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
