"use client";

import { useEffect, useRef, useState } from "react";

export type SupportStreamEvent =
  | { name: "hello"; data: { identity: { kind: string; id?: string; isAgent?: boolean }; agents: unknown[] } }
  | { name: "message"; data: Record<string, unknown> }
  | { name: "conversation"; data: Record<string, unknown> }
  | { name: "typing"; data: { conversationId: string; senderType: string; isTyping: boolean } }
  | { name: "read"; data: { conversationId: string; kind: string; by?: string; at?: string; messageId?: string } }
  | { name: "presence"; data: { agents: { id: string; name: string | null; avatarUrl: string | null; status: string; online: boolean }[] } }
  | { name: "notification"; data: { kind?: string; conversationId?: string; title?: string; body?: string } };

/** One EventSource per widget with bounded exponential retry backoff. */
export function useSupportStream(onEvent: (e: SupportStreamEvent) => void, onReconnect?: () => void) {
  const [connected, setConnected] = useState(false);
  const handlerRef = useRef(onEvent);
  useEffect(() => { handlerRef.current = onEvent; }, [onEvent]);
  const reconnectRef = useRef(onReconnect);
  useEffect(() => { reconnectRef.current = onReconnect; }, [onReconnect]);
  const esRef = useRef<EventSource | null>(null);
  const hiddenSinceRef = useRef<number | null>(null);
  const everConnectedRef = useRef(false);

  useEffect(() => {
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;

    const clearRetry = () => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
    };

    const closeCurrent = () => {
      const current = esRef.current;
      esRef.current = null;
      current?.close();
      setConnected(false);
    };

    const scheduleReconnect = () => {
      if (stopped || retryTimer || document.visibilityState !== "visible") return;
      const baseDelay = Math.min(3000 * 2 ** Math.min(retryAttempt, 5), 60_000);
      retryAttempt = Math.min(retryAttempt + 1, 5);
      const delay = baseDelay + Math.floor(Math.random() * 1000);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        open();
      }, delay);
    };

    const open = () => {
      if (stopped || esRef.current || document.visibilityState !== "visible") return;
      clearRetry();
      const es = new EventSource("/api/support/stream");
      esRef.current = es;

      es.onopen = () => {
        if (esRef.current !== es) return;
        setConnected(true);
        retryAttempt = 0;
        if (everConnectedRef.current) reconnectRef.current?.();
        everConnectedRef.current = true;
      };

      es.onerror = () => {
        setConnected(false);
        if (esRef.current === es) esRef.current = null;
        // Close native EventSource retry; all retries are explicitly throttled.
        es.close();
        scheduleReconnect();
      };

      const names = ["hello", "message", "conversation", "typing", "read", "presence", "notification"] as const;
      for (const name of names) {
        es.addEventListener(name, (ev) => {
          try {
            const data = JSON.parse((ev as MessageEvent).data);
            handlerRef.current({ name, data } as SupportStreamEvent);
          } catch {
            // Ignore malformed events without closing the stream.
          }
        });
      }
    };

    const visibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenSinceRef.current ??= Date.now();
        return;
      }
      hiddenSinceRef.current = null;
      if (!esRef.current) {
        clearRetry();
        open();
      }
    };

    const watchdog = setInterval(() => {
      if (document.visibilityState !== "visible") {
        if (hiddenSinceRef.current && Date.now() - hiddenSinceRef.current > 120_000 && esRef.current) {
          closeCurrent();
          clearRetry();
        }
        return;
      }
      hiddenSinceRef.current = null;
      if (!esRef.current && !retryTimer) open();
    }, 30_000);

    const pageHide = () => { clearRetry(); closeCurrent(); };
    const pageShow = () => {
      if (document.visibilityState === "visible" && !esRef.current) open();
    };

    open();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pageHide);
    window.addEventListener("pageshow", pageShow);

    return () => {
      stopped = true;
      clearRetry();
      clearInterval(watchdog);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pageHide);
      window.removeEventListener("pageshow", pageShow);
      closeCurrent();
    };
  }, []);

  return connected;
}