"use client";

import { useCallback, useEffect, useState } from "react";
import { trackEvent } from "@/lib/analytics/ga4";

/**
 * PushOptInCard — the single entry point for Web Push subscriptions.
 *
 * Mutual-exclusion guarantee: exactly ONE provider is active site-wide
 * (server-resolved via /api/retargeting/config). The card registers only
 * that provider's service worker, unsubscribes any stale previous-provider
 * subscription, and blocks double registration through localStorage.
 *
 * Providers:
 *  - webpush: native VAPID flow (zero-cost default)
 *  - fcm: modular Firebase Web SDK (dynamic ESM import, no legacy compat)
 *  - onesignal: official OneSignalSDK.page.js + OneSignalSDKWorker.js
 */

type PublicConfig = {
  pushProvider: "webpush" | "fcm" | "onesignal" | null;
  pushEnabled: boolean;
  anonymousPush: boolean;
  vapidPublicKey: string | null;
  firebase: {
    apiKey: string; authDomain: string; projectId: string;
    messagingSenderId: string; appId: string; vapidKey: string;
  } | null;
  onesignalAppId: string | null;
};

const PROVIDER_KEY = "rtActivePushProvider";
const DISMISS_KEY = "rtPushDismissed";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const clean = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(clean);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

function loadOneSignal(appId: string): Promise<{ id: string | null; optedIn: boolean }> {
  return new Promise((resolve, reject) => {
    const w = window as unknown as {
      OneSignalDeferred?: Array<(sdk: unknown) => void>;
      OneSignal?: {
        Slidedown?: { promptPush: () => Promise<void> };
        User?: { PushSubscription?: { optedIn: boolean; id: string | null } };
        registerForPushNotifications?: () => Promise<void>;
        init: (opts: { appId: string }) => Promise<void>;
      };
    };
    w.OneSignalDeferred = w.OneSignalDeferred ?? [];
    const timer = setTimeout(() => reject(new Error("OneSignal load timeout")), 15000);
    w.OneSignalDeferred.push(async (sdk) => {
      try {
        const one = sdk as NonNullable<typeof w.OneSignal>;
        await one.init({ appId });
        clearTimeout(timer);
        setTimeout(() => {
          const sub = one.User?.PushSubscription;
          resolve({ id: sub?.id ?? null, optedIn: !!sub?.optedIn });
        }, 1200);
      } catch (e) {
        clearTimeout(timer);
        reject(e);
      }
    });
    if (!document.getElementById("onesignal-sdk")) {
      const script = document.createElement("script");
      script.id = "onesignal-sdk";
      script.src = "https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js";
      script.defer = true;
      script.onerror = () => {
        clearTimeout(timer);
        reject(new Error("OneSignal SDK load failed"));
      };
      document.head.appendChild(script);
    }
  });
}

export function PushOptInCard() {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setDismissed(localStorage.getItem(DISMISS_KEY) === "1");
    if (typeof Notification !== "undefined") setPermission(Notification.permission);
    void (async () => {
      try {
        const res = await fetch("/api/retargeting/config");
        if (!res.ok) return;
        const data = (await res.json()) as PublicConfig;
        setConfig(data);
        if (data.pushProvider && data.pushEnabled) {
          await registerProviderWorker(data);
          // Detect an existing subscription of the ACTIVE provider only.
          const activeProvider = localStorage.getItem(PROVIDER_KEY);
          if (activeProvider === data.pushProvider && navigator.serviceWorker.controller) {
            const reg = await navigator.serviceWorker.getRegistration();
            const existing = await reg?.pushManager.getSubscription();
            setSubscribed(!!existing || Notification.permission === "granted");
          }
          if (activeProvider && activeProvider !== data.pushProvider) {
            // Provider switched server-side → clean the old local marker.
            localStorage.removeItem(PROVIDER_KEY);
          }
        }
      } catch {
        /* config unavailable → stay silent */
      }
    })();
  }, []);

  const registerProviderWorker = useCallback(async (cfg: PublicConfig) => {
    if (!("serviceWorker" in navigator)) return;
    if (cfg.pushProvider === "webpush") {
      await navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    } else if (cfg.pushProvider === "fcm" && cfg.firebase) {
      const p = new URLSearchParams({
        apiKey: cfg.firebase.apiKey, authDomain: cfg.firebase.authDomain,
        projectId: cfg.firebase.projectId, messagingSenderId: cfg.firebase.messagingSenderId,
        appId: cfg.firebase.appId,
      });
      await navigator.serviceWorker.register(`/firebase-messaging-sw.js?${p.toString()}`, { scope: "/" }).catch(() => {});
    } else if (cfg.pushProvider === "onesignal") {
      await navigator.serviceWorker.register("/OneSignalSDKWorker.js", { scope: "/" }).catch(() => {});
    }
  }, []);

  const subscribe = useCallback(async () => {
    if (!config?.pushProvider) return;
    setBusy(true);
    setMessage(null);
    try {
      if (config.pushProvider === "webpush" && config.vapidPublicKey) {
        const permission = await Notification.requestPermission();
        setPermission(permission);
        if (permission !== "granted") {
          setMessage("دسترسی اعلان رد شد؛ از تنظیمات مرورگر می‌توانید فعال کنید.");
          return;
        }
        const reg = await navigator.serviceWorker.ready;
        const existing = await reg.pushManager.getSubscription();
        const sub = existing ?? await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey),
        });
        const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
        const res = await fetch("/api/retargeting/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: "webpush",
            endpoint: json.endpoint ?? sub.endpoint,
            p256dh: json.keys?.p256dh,
            auth: json.keys?.auth,
          }),
        });
        if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string })?.error ?? "خطا");
        localStorage.setItem(PROVIDER_KEY, "webpush");
        setSubscribed(true);
        trackEvent("push_subscribed", { notification_channel: "webpush" });
        setMessage("اعلان‌های ویلاسنتو فعال شد ✅");
      } else if (config.pushProvider === "fcm" && config.firebase) {
        const [{ initializeApp, getApps }, { getMessaging, getToken, isSupported }] = await Promise.all([
          import("firebase/app"),
          import("firebase/messaging"),
        ]);
        if (!(await isSupported())) {
          setMessage("مرورگر شما از اعلان وب پشتیبانی نمی‌کند.");
          return;
        }
        const app = getApps().length ? getApps()[0] : initializeApp({
          apiKey: config.firebase.apiKey,
          authDomain: config.firebase.authDomain,
          projectId: config.firebase.projectId,
          messagingSenderId: config.firebase.messagingSenderId,
          appId: config.firebase.appId,
        });
        const messaging = getMessaging(app);
        const permission = await Notification.requestPermission();
        setPermission(permission);
        if (permission !== "granted") {
          setMessage("دسترسی اعلان رد شد؛ از تنظیمات مرورگر می‌توانید فعال کنید.");
          return;
        }
        const reg = await navigator.serviceWorker.ready;
        const token = await getToken(messaging, {
          vapidKey: config.firebase.vapidKey || undefined,
          serviceWorkerRegistration: reg,
        });
        if (!token) throw new Error("توکن FCM دریافت نشد");
        const res = await fetch("/api/retargeting/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: "fcm", endpoint: token }),
        });
        if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string })?.error ?? "خطا");
        localStorage.setItem(PROVIDER_KEY, "fcm");
        setSubscribed(true);
        trackEvent("push_subscribed", { notification_channel: "fcm" });
        setMessage("اعلان‌های ویلاسنتو فعال شد ✅");
      } else if (config.pushProvider === "onesignal" && config.onesignalAppId) {
        const { id, optedIn } = await loadOneSignal(config.onesignalAppId);
        if (!optedIn || !id) {
          setMessage("دسترسی اعلان رد شد یا ثبت‌نام کامل نشد؛ دوباره تلاش کنید.");
          return;
        }
        const res = await fetch("/api/retargeting/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: "onesignal", endpoint: id }),
        });
        if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string })?.error ?? "خطا");
        localStorage.setItem(PROVIDER_KEY, "onesignal");
        setSubscribed(true);
        trackEvent("push_subscribed", { notification_channel: "onesignal" });
        setMessage("اعلان‌های ویلاسنتو فعال شد ✅");
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "خطای نامشخص در فعال‌سازی اعلان‌ها");
    } finally {
      setBusy(false);
    }
  }, [config]);

  const unsubscribe = useCallback(async () => {
    if (!config?.pushProvider) return;
    setBusy(true);
    try {
      if (config.pushProvider === "webpush") {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          const endpoint = sub.endpoint;
          await sub.unsubscribe();
          await fetch(`/api/retargeting/push/subscribe?endpoint=${encodeURIComponent(endpoint)}`, { method: "DELETE" });
        }
      } else {
        await fetch("/api/retargeting/push/subscribe", { method: "DELETE" });
      }
      localStorage.removeItem(PROVIDER_KEY);
      setSubscribed(false);
      trackEvent("push_unsubscribed", { notification_channel: config.pushProvider });
      setMessage("اشتراک اعلان لغو شد.");
    } catch {
      setMessage("لغو اشتراک ناموفق بود.");
    } finally {
      setBusy(false);
    }
  }, [config]);

  // Re-subscribe signal from the service worker (pushsubscriptionchange).
  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.data?.type === "RETARGETING_RESUBSCRIBE" && !busy) void subscribe();
    };
    navigator.serviceWorker?.addEventListener("message", handler);
    return () => navigator.serviceWorker?.removeEventListener("message", handler);
  }, [subscribe, busy]);

  // Nothing to render when push is unavailable, already granted, or dismissed.
  if (!config?.pushEnabled || !config.pushProvider) return null;
  if (permission === "granted" || subscribed || dismissed) return null;
  if (typeof Notification === "undefined") return null;

  return (
    <div
      className="fixed bottom-4 left-4 z-50 max-w-xs rounded-2xl border border-border/70 bg-card p-4 shadow-lg"
      role="dialog"
      aria-label="فعال‌سازی اعلان‌ها"
    >
      <p className="text-sm font-bold">اعلان‌های ویلاسنتو</p>
      <p className="mt-1 text-xs text-muted-foreground leading-5">
        از ملک‌های جدید، تغییر قیمت نشان‌شده‌ها و پیشنهادهای مرتبط باخبر شوید.
      </p>
      {message ? <p className="mt-2 text-xs text-primary leading-5">{message}</p> : null}
      <div className="mt-3 flex items-center gap-2">
        <button
          onClick={subscribe}
          disabled={busy}
          className="rounded-xl bg-primary px-3.5 py-2 text-xs font-bold text-primary-foreground shadow disabled:opacity-60"
        >
          {busy ? "در حال انجام…" : "فعال‌سازی اعلان‌ها"}
        </button>
        <button
          onClick={() => {
            localStorage.setItem(DISMISS_KEY, "1");
            setDismissed(true);
          }}
          className="rounded-xl border px-3 py-2 text-xs font-bold text-muted-foreground hover:bg-muted"
        >
          بعداً
        </button>
      </div>
    </div>
  );
}
