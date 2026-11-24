"use client";

/**
 * Lazy, LCP-safe mount point for the support messenger.
 * - client-only (dynamic ssr:false) → zero SSR cost
 * - deferred until after hydration + idle → never blocks LCP on listing pages
 * - tiny error boundary so a widget failure can never break the page
 */

import { Component, useEffect, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";

const Widget = dynamic(
  () => import("./SupportWidget").then((m) => ({ default: m.SupportWidget })),
  { ssr: false }
);

class SupportErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { /* swallow — support must never break the site */ }
  render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

export function SupportMount() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const start = () => setReady(true);
    const t = setTimeout(start, 1800); // always mount eventually (badge needs it)
    const idle = typeof window.requestIdleCallback === "function"
      ? window.requestIdleCallback(start, { timeout: 3000 })
      : null;
    return () => {
      clearTimeout(t);
      if (idle && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idle);
    };
  }, []);

  if (!ready) return null;
  return (
    <SupportErrorBoundary>
      <Widget />
    </SupportErrorBoundary>
  );
}
