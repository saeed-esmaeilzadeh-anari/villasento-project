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

/** EventSource stream enabled only while the support UI/session needs live updates. */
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
  const everConnectedRef = useRef(false);

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }

    let stopped = false;
    let pageHidden = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = 5_000;
    let hiddenSince: number | null = null;

    const clearRetry = () => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
    };
    const closeStream = () => {
      clearRetry();
      const current = esRef.current;
      esRef.current = null;
      if (current) current.close();
      setConnected(false);
    };
    const open = () => {
      if (stopped || pageHidden || document.visibilityState !== "visible") return;
      const current = esRef.current;
      if (current && current.readyState !== EventSource.CLOSED) return;
      if (current) current.close();

      const es = new EventSource("/api/support/stream");
      esRef.current = es;
      es.onopen = () => {
        if (stopped || esRef.current !== es) return;
        clearRetry();
        retryDelay = 5_000;
        setConnected(true);
        if (everConnectedRef.current) reconnectRef.current?.();
        everConnectedRef.current = true;
      };
      es.onerror = () => {
        if (stopped || esRef.current !== es) return;
        setConnected(false);
        // EventSource retries itself while CONNECTING. Only retry manually
        // after CLOSED to avoid opening duplicate connections.
        if (es.readyState === EventSource.CLOSED) {
          esRef.current = null;
          es.close();
          clearRetry();
          const wait = retryDelay;
          retryDelay = Math.min(retryDelay * 2, 60_000);
          retryTimer = setTimeout(open, wait);
        }
      };

      const names = ["hello", "message", "conversation", "typing", "read", "presence", "notification"] as const;
      for (const name of names) {
        es.addEventListener(name, (ev) => {
          try {
            const data = JSON.parse((ev as MessageEvent).data);
            handlerRef.current({ name, data } as SupportStreamEvent);
          } catch {
            // Ignore malformed events.
          }
        });
      }
    };

    const visibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenSince = Date.now();
        return;
      }
      hiddenSince = null;
      pageHidden = false;
      open();
    };
    const onPageHide = () => { pageHidden = true; closeStream(); };
    const onPageShow = () => { pageHidden = false; open(); };
    const watchdog = window.setInterval(() => {
      if (document.visibilityState !== "visible") {
        if (hiddenSince && Date.now() - hiddenSince > 120_000) closeStream();
        return;
      }
      hiddenSince = null;
      open();
    }, 30_000);

    open();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      stopped = true;
      window.clearInterval(watchdog);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      closeStream();
    };
  }, [enabled]);

  return connected;
}
