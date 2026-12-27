(() => {
  const CHANNEL = "VILASENTO_DIVAR_BRIDGE";
  if (!["https://vilasento.ir", "https://www.vilasento.ir"].includes(location.origin)) return;
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const message = event.data;
    if (!message || message.channel !== CHANNEL || !["PING", "CONNECT", "DISCONNECT", "RUN"].includes(message.type)) return;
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
