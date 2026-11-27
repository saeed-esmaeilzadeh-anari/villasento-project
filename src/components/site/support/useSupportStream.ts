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

/**
 * Opens the live channel only while support is in use, a conversation is
 * active, or an operator is signed in. Closed connections use bounded
 * exponential backoff to protect the host when the database/network fails.
 */
export function useSupportStream(
  onEvent: (e: SupportStreamEvent) => void,
  onReconnect?: () => void,
  enabled = true
) {
  const [connected, setConnected] = useState(false);
  const handlerRef = useRef(onEvent);
  useEffect(() => { handlerRef.current = onEvent; }, [onEvent]);
  const reconnectRef = useRef(onReconnect);
  useEffect(() => { reconnectRef.current = onReconnect; }, [onReconnect]);

  const esRef = useRef<EventSource | null>(null);
  const hiddenSinceRef = useRef<number | null>(null);
  const everConnectedRef = useRef(false);

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }

    let stopped = false;
    let pageHidden = false;
    // Window timers are numeric in the browser DOM typings.
    let retryTimer: number | null = null;
    let retryAttempt = 0;

    const clearRetry = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const closeCurrent = () => {
      const current = esRef.current;
      esRef.current = null;
      if (current) current.close();
      setConnected(false);
    };

    const open = () => {
      if (stopped || pageHidden || esRef.current || document.visibilityState !== "visible") return;

      const es = new EventSource("/api/support/stream");
      esRef.current = es;
      es.onopen = () => {
        if (stopped || esRef.current !== es) return;
        clearRetry();
        retryAttempt = 0;
        setConnected(true);
        if (everConnectedRef.current) reconnectRef.current?.();
        everConnectedRef.current = true;
      };
      es.onerror = () => {
        if (stopped || esRef.current !== es) return;
        setConnected(false);
        es.close();
        esRef.current = null;
        if (document.visibilityState !== "visible" || retryTimer !== null) return;

        const delay = Math.min(60_000, 5_000 * (2 ** Math.min(retryAttempt, 4)));
        retryAttempt += 1;
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          open();
        }, delay);
      };

      const names = ["hello", "message", "conversation", "typing", "read", "presence", "notification"] as const;
      for (const name of names) {
        es.addEventListener(name, (ev) => {
          try {
            const data = JSON.parse((ev as MessageEvent).data);
            handlerRef.current({ name, data } as SupportStreamEvent);
          } catch {
            // Ignore malformed events without terminating the stream.
          }
        });
      }
    };

    const visibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenSinceRef.current = Date.now();
        return;
      }
      hiddenSinceRef.current = null;
      pageHidden = false;
      clearRetry();
      if (!esRef.current) open();
    };

    const pageHide = () => {
      pageHidden = true;
      clearRetry();
      closeCurrent();
    };
    const pageShow = () => {
      pageHidden = false;
      if (document.visibilityState === "visible") open();
    };

    const watchdog = window.setInterval(() => {
      if (document.visibilityState !== "visible") {
        if (hiddenSinceRef.current && Date.now() - hiddenSinceRef.current > 120_000) {
          clearRetry();
          closeCurrent();
        }
        return;
      }
      hiddenSinceRef.current = null;
      if (!esRef.current) open();
    }, 30_000);

    open();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pageHide);
    window.addEventListener("pageshow", pageShow);

    return () => {
      stopped = true;
      clearRetry();
      window.clearInterval(watchdog);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pageHide);
      window.removeEventListener("pageshow", pageShow);
      closeCurrent();
    };
  }, [enabled]);

  return connected;
}
