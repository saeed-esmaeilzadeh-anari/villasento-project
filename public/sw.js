/* VilaSento Smart Retargeting — Web Push service worker (VAPID provider).
 * Handles: push event → showNotification, notificationclick → attribution +
 * open/focus, pushsubscriptionchange → client re-subscribe signal.
 * The payload contract matches src/lib/retargeting/types.ts
 * (PushNotificationPayload): {title, body, url, eventKey, campaignId}.
 */

self.addEventListener("install", (event) => {
  self.skipWaiting();
  if (event && event.waitUntil) event.waitUntil(Promise.resolve());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function safeParse(raw) {
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return null;
    const title = typeof data.title === "string" ? data.title.slice(0, 120) : "";
    const body = typeof data.body === "string" ? data.body.slice(0, 300) : "";
    if (!title || !body) return null;
    let url = "/";
    if (typeof data.url === "string" && data.url.startsWith("/") && !data.url.startsWith("//")) {
      url = data.url;
    }
    return {
      title,
      body,
      url,
      eventKey: typeof data.eventKey === "string" ? data.eventKey.slice(0, 60) : "campaign_generic",
      campaignId: typeof data.campaignId === "string" ? data.campaignId.slice(0, 40) : undefined,
      notificationChannel: "WEBPUSH",
    };
  } catch (e) {
    return null;
  }
}

self.addEventListener("push", (event) => {
  const payload = safeParse(event.data ? event.data.text() : "null")
    || { title: "ویلاسنتو", body: "اعلان جدید", url: "/", eventKey: "campaign_generic" };
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/logo.svg",
      badge: "/logo.svg",
      dir: "rtl",
      lang: "fa",
      tag: payload.eventKey,
      data: payload,
    })
  );
});

function attributionUrl(payload) {
  const base = self.location.origin;
  const url = new URL(base + payload.url);
  url.searchParams.set("ntf_click", "1");
  url.searchParams.set("ntf_channel", "WEBPUSH");
  if (payload.campaignId) url.searchParams.set("ntf_campaign", payload.campaignId);
  url.searchParams.set("utm_source", "webpush");
  url.searchParams.set("utm_medium", "retargeting");
  if (payload.campaignId) url.searchParams.set("utm_campaign", payload.campaignId);
  return url.toString();
}

async function reportClick(payload) {
  try {
    await fetch("/api/retargeting/notification-click", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ campaignId: payload.campaignId, channel: "WEBPUSH", url: payload.url }),
      keepalive: true,
    });
  } catch (e) {
    /* best effort */
  }
}

self.addEventListener("notificationclick", (event) => {
  const payload = (event.notification && event.notification.data) || { url: "/" };
  event.notification.close();
  const target = attributionUrl(payload);
  event.waitUntil(
    (async () => {
      await reportClick(payload);
      const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientList) {
        try {
          const sameApp = new URL(client.url).origin === self.location.origin;
          if (sameApp && "focus" in client) {
            await client.focus();
            client.postMessage({ type: "RETARGETING_NOTIFICATION_CLICK", payload });
            if ("navigate" in client) {
              try { await client.navigate(target); } catch (e) { /* navigation may be blocked */ }
            }
            return;
          }
        } catch (e) { /* next client */ }
      }
      if (self.clients.openWindow) await self.clients.openWindow(target);
    })()
  );
});

/** Browser rotated the subscription — ping the client to re-subscribe. */
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientList) {
        client.postMessage({ type: "RETARGETING_RESUBSCRIBE" });
      }
    })()
  );
});
