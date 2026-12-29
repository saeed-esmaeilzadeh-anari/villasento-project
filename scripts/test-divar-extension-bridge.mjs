import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

const manifest = JSON.parse(await read("extension/divar-session-bridge/manifest.json"));
assert.equal(manifest.version, "1.3.0");
for (const permission of ["tabs", "scripting"]) {
  assert.ok(manifest.permissions.includes(permission), `permission includes ${permission}`);
}
for (const pattern of ["http://localhost/*", "http://127.0.0.1/*"]) {
  assert.ok(manifest.host_permissions.includes(pattern), `host permission includes ${pattern}`);
  assert.ok(manifest.content_scripts[0].matches.includes(pattern), `content script matches ${pattern}`);
}

const bridgeSource = await read("extension/divar-session-bridge/bridge.js");
const workerSource = await read("extension/divar-session-bridge/service-worker.js");
const intentRoute = await read("src/app/api/admin/lead-crawler/extension/intent/route.ts");

assert.ok(intentRoute.includes("new URL(requestUrl).origin"), "intent route allows its own local development request origin");
assert.ok(intentRoute.includes('process.env.NODE_ENV !== "production"'), "local origins are not added to the production allowlist");

function createBridge(origin) {
  const handlers = {};
  const posted = [];
  const sent = [];
  const fakeWindow = {
    addEventListener(type, callback) { handlers[type] = callback; },
    postMessage(data, targetOrigin) { posted.push({ data, targetOrigin }); }
  };
  const context = {
    location: { origin },
    window: fakeWindow,
    chrome: {
      runtime: {
        lastError: null,
        sendMessage(message, callback) {
          sent.push(message);
          callback({ ok: true, result: { enabled: true, sessionDetected: true } });
        }
      }
    },
    Set
  };

  vm.runInNewContext(bridgeSource, context);
  return { handlers, posted, sent, window: fakeWindow };
}

const localBridge = createBridge("http://localhost:3000");
assert.equal(typeof localBridge.handlers.message, "function", "bridge injects on localhost:3000");
localBridge.handlers.message({
  source: localBridge.window,
  origin: "http://localhost:3000",
  data: { channel: "VILASENTO_DIVAR_BRIDGE", type: "TAB_SHEYPOOR_CONTACT", requestId: "local-tab" }
});
assert.equal(localBridge.sent.length, 1, "local bridge forwards the tab contact request to the extension worker");
assert.equal(localBridge.posted[0].data.requestId, "local-tab", "local bridge returns the matching response");

const unsupportedBridge = createBridge("http://localhost:3001");
assert.equal(unsupportedBridge.handlers.message, undefined, "unsupported local ports do not receive the bridge");

let storedEnabled = true;
const fetchCalls = [];
let messageListener;
const runPayload = { data: { id: "run-test" } };
const context = {
  URL,
  Set,
  chrome: {
    cookies: {
      getAll: async () => [
        { name: "token", value: "current-session-jwt" },
        { name: "did", value: "device-id-123" },
        { name: "player_id", value: "test-player" },
        { name: "unrelated", value: "must-not-be-sent" }
      ]
    },
    storage: {
      session: {
        get: async () => ({ enabled: storedEnabled }),
        set: async ({ enabled }) => { storedEnabled = enabled; }
      }
    },
    runtime: {
      onMessage: {
        addListener(callback) { messageListener = callback; }
      }
    }
  },
  fetch: async (url, options) => {
    fetchCalls.push({ url, options });
    return { ok: true, json: async () => runPayload };
  }
};

vm.runInNewContext(workerSource, context);
assert.equal(typeof messageListener, "function", "service worker registers its message listener");

function dispatch(message, sender) {
  return new Promise((resolve, reject) => {
    let timer;
    const respond = (value) => {
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    const keepAlive = messageListener(message, sender, respond);
    if (keepAlive !== true) {
      resolve(null);
      return;
    }
    timer = setTimeout(() => reject(new Error("Service worker response timed out")), 1500);
  });
}

const channel = "VILASENTO_DIVAR_BRIDGE";
const localPing = await dispatch({ channel, type: "PING" }, { url: "http://localhost:3000/admin" });
assert.equal(localPing?.ok, true, "local-origin ping is accepted");
assert.equal(localPing?.result?.sessionDetected, true, "Divar session cookie is detected");

const localRun = await dispatch(
  { channel, type: "RUN", intentId: "local-intent-1234567890123456789012345678901234567890" },
  { url: "http://localhost:3000/admin" }
);
assert.equal(localRun?.ok, true, "local-origin run request completes");
assert.equal(fetchCalls[0]?.url, "http://localhost:3000/api/admin/lead-crawler/extension/run", "local run is sent to the local Next.js server");
const localBody = JSON.parse(fetchCalls[0].options.body);
assert.equal(localBody.cookie, "token=current-session-jwt; did=device-id-123; player_id=test-player", "only allowlisted current Divar cookies are forwarded");

const productionRun = await dispatch(
  { channel, type: "RUN", intentId: "production-intent-1234567890123456789012345678901234567890" },
  { url: "https://vilasento.ir/admin" }
);
assert.equal(productionRun?.ok, true, "production-origin run request completes");
assert.equal(fetchCalls[1]?.url, "https://www.vilasento.ir/api/admin/lead-crawler/extension/run", "production requests use the canonical www host");

const rejected = await dispatch(
  { channel, type: "PING" },
  { url: "http://localhost:3001/admin" }
);
assert.equal(rejected, null, "unapproved local ports are rejected");

console.log("✅ Divar extension bridge tests passed (manifest, local injection, origin routing, cookie allowlist).");
