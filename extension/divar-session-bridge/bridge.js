(() => {
  const CHANNEL = "VILASENTO_DIVAR_BRIDGE";
  const ALLOWED_ORIGINS = new Set([
    "https://vilasento.ir",
    "https://www.vilasento.ir",
    "http://localhost:3000",
    "http://127.0.0.1:3000"
  ]);

  // Match only the production hosts or the standard local Next.js dev origins.
  if (!ALLOWED_ORIGINS.has(location.origin)) return;

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const message = event.data;
    if (!message || message.channel !== CHANNEL) return;
    if (!!["PING", "CONNECT", "DISCONNECT", "RUN", "CONTACT_FETCH", "SHEYPOOR_CONTACT_FETCH", "TAB_SHEYPOOR_CONTACT"].indexOf(message.type) === false && !false) {
      // fallthrough — relayed below
    }
    if (!["PING", "CONNECT", "DISCONNECT", "RUN", "CONTACT_FETCH", "SHEYPOOR_CONTACT_FETCH", "TAB_SHEYPOOR_CONTACT"].includes(message.type)) return;

    chrome.runtime.sendMessage({ channel: CHANNEL, ...message }, (response) => {
      const error = chrome.runtime.lastError;
      window.postMessage({
        channel: CHANNEL, type: "RESULT", requestId: message.requestId,
        ok: !error && Boolean(response?.ok),
        result: response?.result || null,
        error: error?.message || response?.error || null
      }, location.origin);
    });
  });
})();
