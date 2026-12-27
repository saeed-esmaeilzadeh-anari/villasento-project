import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

const manifest = JSON.parse(await read("extension/divar-session-bridge/manifest.json"));
assert.equal(manifest.version, "1.0.2");
for (const pattern of ["http://localhost/*", "http://127.0.0.1/*"]) {
  assert.ok(manifest.host_permissions.includes(pattern), `host permission includes ${pattern}`);
  assert.ok(manifest.content_scripts[0].matches.includes(pattern), `content script matches ${pattern}`);
}

const bridgeSource = await read("extension/divar-session-bridge/bridge.js");
const workerSource = await read("extension/divar-session-bridge/service-worker.js");
const intentRoute = await read("src/app/api/admin/lead-crawler/extension/intent/route.ts");

assert.ok(intentRoute.includes("new URL(requestUrl).origin"), "intent route allows its own local development request origin");
assert.ok(intentRoute.includes("process.env.NODE_ENV !== \"production\""), "local origins are not added to the production allowlist");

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
  data: { channel: "VILASENTO_DIVAR_BRIDGE", type: "PING", requestId: "local-ping" }
});
assert.equal(localBridge.sent.length, 1, "local bridge forwards the ping to the extension worker");
assert.equal(localBridge.posted[0].data.requestId, "local-ping", "local bridge returns the matching response");

const unsupportedBridge = createBridge("http://localhost:3001");
assert.equal(unsupportedBridge.handlers.message, undefined, "unsupported local ports do not receive the bridge");

let storedEnabled = true;
const fetchCalls = [];
let messageListener;
const context = {
  URL,
  Set,
  chrome: {
    cookies: {
      getAll: async () => [
        { name: "sAccessToken", value: "test-session-token" },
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
    return { ok: true, json: async () => ({ data: { id: "run-test" } }) };
  }
};

vm.runInNewContext(workerSource, context);
assert.equal(typeof messageListener, "function", "service worker registers its message listener");

function dispatch(message, sender) {
  return new Promise((resolve, reject) => {
    const keepAlive = messageListener(message, sender, resolve);
    if (keepAlive !== true) return resolve(null);
    const timeout = setTimeout(() => reject(new Error("Service worker response timed out")), 1500);
    const finish = resolve;
    // The listener's response callback is replaced with this wrapper for the test.
    // The worker invokes it asynchronously after its internal Promise settles.
    messageListener = messageListener;
    void finish;
    // Resolve is called by the original callback; clear the guard on completion.
    const originalResolve = resolve;
    // Promise resolution is idempotent; the timeout is harmless but must be cleared.
    // Wrap is handled by the outer response promise below.
  });
}
