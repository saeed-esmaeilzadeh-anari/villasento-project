/* VilaSento Smart Retargeting — FCM background service worker.
 * Registered ONLY when the active Web Push provider is "fcm" (mutual
 * exclusion with sw.js is enforced client-side). Uses the official Firebase
 * compat scripts (importScripts is the documented FCM SW pattern).
 */
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");

// Config placeholders are replaced at runtime by the app? — NO: service
// workers cannot read page env. The app passes the config via query params
// when registering this worker (PushOptInCard fetches /api/retargeting/config
// and registers `firebase-messaging-sw.js?apiKey=…&projectId=…` etc.).
const params = new URL(self.location.href).searchParams;
const firebaseConfig = {
  apiKey: params.get("apiKey") || "",
  authDomain: params.get("authDomain") || "",
  projectId: params.get("projectId") || "",
  messagingSenderId: params.get("messagingSenderId") || "",
  appId: params.get("appId") || "",
};

try {
  firebase.initializeApp(firebaseConfig);
  const messaging = firebase.messaging();

  messaging.onBackgroundMessage((payload) => {
    const data = payload.data || {};
    const title = (payload.notification && payload.notification.title) || data.title || "ویلاسنتو";
    const body = (payload.notification && payload.notification.body) || data.body || "";
    let url = "/";
    if (typeof data.url === "string" && data.url.startsWith("/") && !data.url.startsWith("//")) url = data.url;
    const base = self.location.origin;
    const target = new URL(base + url);
    target.searchParams.set("ntf_click", "1");
    target.searchParams.set("ntf_channel", "FCM");
    if (data.campaignId) {
      target.searchParams.set("ntf_campaign", data.campaignId);
      target.searchParams.set("utm_campaign", data.campaignId);
    }
    target.searchParams.set("utm_source", "fcm");
    target.searchParams.set("utm_medium", "retargeting");

    self.registration.showNotification(title, {
      body,
      icon: "/logo.svg",
      badge: "/logo.svg",
      dir: "rtl",
      lang: "fa",
      tag: data.eventKey || "campaign_generic",
      data: { url: target.toString(), campaignId: data.campaignId, channel: "FCM" },
    });
  });
} catch (e) {
  console.error("[FCM_SW_INIT]", e);
}

self.addEventListener("notificationclick", (event) => {
  const data = (event.notification && event.notification.data) || {};
  event.notification.close();
  const target = typeof data.url === "string" && data.url.startsWith(self.location.origin)
    ? data.url
    : self.location.origin + "/";
  event.waitUntil(
    (async () => {
      try {
        await fetch("/api/retargeting/notification-click", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ campaignId: data.campaignId, channel: "FCM", url: target }),
          keepalive: true,
        });
      } catch (e) { /* best effort */ }
      const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientList) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus();
          if ("navigate" in client) {
            try { await client.navigate(target); } catch (e) { /* blocked */ }
          }
          return;
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(target);
    })()
  );
});
