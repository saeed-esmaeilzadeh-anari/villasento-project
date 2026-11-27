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
 * EventSource channel for the support messenger.
 * - auto-reconnect (EventSource native + explicit health checks)
 * - pauses while the tab is hidden longer than 2 minutes (no useless sockets)
 * - cleaned up on unmount (no leaks)
 */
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

    const open = () => {
      if (stopped || esRef.current) return;
      const es = new EventSource("/api/support/stream");
      esRef.current = es;
      es.onopen = () => {
        setConnected(true);
        if (everConnectedRef.current) {
          // reconnected after a drop — let the app re-sync missed data
          everConnectedRef.current = true;
          reconnectRef.current?.();
        }
        everConnectedRef.current = true;
      };
      es.onerror = () => {
        setConnected(false);
        // EventSource auto-retries; if the socket died hard, restart it
        if (es.readyState === EventSource.CLOSED) {
          esRef.current = null;
          setTimeout(open, 2500);
        }
      };
      const names = ["hello", "message", "conversation", "typing", "read", "presence", "notification"] as const;
      for (const name of names) {
        es.addEventListener(name, (ev) => {
          try {
            const data = JSON.parse((ev as MessageEvent).data);
            handlerRef.current({ name, data } as SupportStreamEvent);
          } catch { /* malformed event — ignore */ }
        });
      }
    };

    const visibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenSinceRef.current = Date.now();
      } else {
        hiddenSinceRef.current = null;
        // reconnect immediately on return if the socket dropped
        if (!esRef.current || esRef.current.readyState === EventSource.CLOSED) open();
      }
    };
    const watchdog = setInterval(() => {
      if (document.visibilityState !== "visible") {
        // stop burning the socket during long-hidden tabs; recover on return
        if (hiddenSinceRef.current && Date.now() - hiddenSinceRef.current > 120_000 && esRef.current) {
          esRef.current.close();
          esRef.current = null;
          setConnected(false);
        }
        return;
      }
      hiddenSinceRef.current = null;
      // visible → self-heal the socket no matter why it dropped
      if (!esRef.current) open();
    }, 30_000);

    open();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", () => { esRef.current?.close(); esRef.current = null; });

    return () => {
      stopped = true;
      clearInterval(watchdog);
      document.removeEventListener("visibilitychange", visibility);
      esRef.current?.close();
      esRef.current = null;
      setConnected(false);
    };
  }, []);

  return connected;
}
