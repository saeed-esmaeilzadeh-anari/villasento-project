"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { BrandLoader } from "./BrandLoader";
import { PageSkeleton } from "./skeletons";
import { variantForPath } from "./route-variant";

/**
 * بازخورد جابه‌جایی بین صفحه‌ها: نوار پیشرفت، سپس اسکلتون صفحه مقصد.
 *
 * عمداً به‌جای loading.tsx: آن فایل پاسخ را stream می‌کند و صفحه‌هایی که
 * notFound()/redirect دارند به‌جای 404/308 کد 200 برمی‌گردانند (آسیب به سئو).
 */
export const NAVIGATION_START_EVENT = "vs:navigation-start";

const SKELETON_AFTER_MS = 400;
const LONG_WAIT_MS = 5000;
const GIVE_UP_MS = 15000;

/** آیا این آدرس واقعاً صفحه دیگری را باز می‌کند؟ (hash، فایل و API نه) */
function opensAnotherPage(url: URL): boolean {
  if (url.origin !== window.location.origin) return false;
  if (url.pathname.startsWith("/api/") || /\.[a-z0-9]{2,5}$/i.test(url.pathname)) return false;
  return url.pathname + url.search !== window.location.pathname + window.location.search;
}

function Progress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [target, setTarget] = useState<URL | null>(null);
  const [stage, setStage] = useState<"bar" | "skeleton" | "long">("bar");
  const [top, setTop] = useState(0);

  const stop = useCallback(() => { setTarget(null); setStage("bar"); }, []);

  // صفحه جدید رندر شد
  useEffect(() => { stop(); }, [pathname, search, stop]);

  useEffect(() => {
    const start = (href: string) => {
      const url = new URL(href, window.location.href);
      if (!opensAnotherPage(url)) return;
      setStage("bar");
      setTarget(url);
    };
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const element = event.target instanceof Element ? event.target : null;
      const anchor = element?.closest<HTMLAnchorElement>("a[href]");
      if (!anchor) return;
      // دکمه‌های داخل کارت (علاقه‌مندی، اشتراک‌گذاری) جابه‌جایی نیستند
      const control = element?.closest("button,input,select,textarea,label,[role=button]");
      if (control && anchor.contains(control)) return;
      if ((anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) return;
      start(anchor.href);
    };
    const onProgrammatic = (event: Event) => start((event as CustomEvent<string>).detail);
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") stop(); };

    document.addEventListener("click", onClick, true);
    window.addEventListener(NAVIGATION_START_EVENT, onProgrammatic);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pageshow", stop); // بازگشت از bfcache
    window.addEventListener("hashchange", stop);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(NAVIGATION_START_EVENT, onProgrammatic);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pageshow", stop);
      window.removeEventListener("hashchange", stop);
    };
  }, [stop]);

  useEffect(() => {
    if (!target) return;
    const skeleton = window.setTimeout(() => {
      setTop(Math.max(0, document.querySelector("header")?.getBoundingClientRect().bottom ?? 0));
      setStage("skeleton");
    }, SKELETON_AFTER_MS);
    const long = window.setTimeout(() => setStage("long"), LONG_WAIT_MS);
    const giveUp = window.setTimeout(stop, GIVE_UP_MS);
    return () => { window.clearTimeout(skeleton); window.clearTimeout(long); window.clearTimeout(giveUp); };
  }, [target, stop]);

  if (!target) return null;
  const path = target.pathname === "/" && target.hash.startsWith("#/") ? target.hash.slice(1) : target.pathname;

  return (
    <>
      <div className="vs-nav-progress" aria-hidden="true"><span /></div>
      {stage !== "bar" && (
        <div className="fixed inset-x-0 bottom-0 z-30 overflow-hidden bg-background" style={{ top }}>
          {stage === "long"
            ? <BrandLoader label="کمی بیشتر از معمول طول کشیده است…" />
            : <PageSkeleton variant={variantForPath(path)} />}
        </div>
      )}
    </>
  );
}

export function NavigationProgress() {
  return (
    <Suspense fallback={null}>
      <Progress />
    </Suspense>
  );
}
