"use client";

/**
 * فهرست مطالب مقاله — چسبان در سایدبار دسکتاپ با اسکرول‌اسپای،
 * آکاردئون (details) در موبایل. variant مشخص می‌کند کدام نسخه رندر شود.
 */

import { useEffect, useState } from "react";
import { faNum } from "@/lib/fa";
import { ListTree } from "lucide-react";
import type { TocItem } from "@/lib/articleText";

function useTocSpy(toc: TocItem[]) {
  const [activeId, setActiveId] = useState<string>("");

  useEffect(() => {
    const headings = toc
      .map((t) => document.getElementById(t.id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (!headings.length) return;

    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) visible.add(e.target.id);
          else visible.delete(e.target.id);
        }
        // نزدیک‌ترین heading بالای viewport
        const above = headings.filter((h) => h.getBoundingClientRect().top <= 120);
        const current = above.length ? above[above.length - 1].id : [...visible][0] ?? "";
        setActiveId(current);
      },
      { rootMargin: "-80px 0px -60% 0px", threshold: [0, 1] },
    );
    headings.forEach((h) => observer.observe(h));
    return () => observer.disconnect();
  }, [toc]);

  return activeId;
}

export function ArticleToc({ toc, variant }: { toc: TocItem[]; variant: "desktop" | "mobile" }) {
  const activeId = useTocSpy(toc);
  if (toc.length < 2) return null;

  const items = (
    <ol className="space-y-1.5">
      {toc.map((t, i) => (
        <li key={t.id}>
          <a
            href={`#${t.id}`}
            className={`block rounded-lg px-2.5 py-1.5 text-xs leading-6 transition-colors ${
              activeId === t.id
                ? "bg-primary/10 font-bold text-primary"
                : t.level === 3
                  ? "text-muted-foreground pr-5 hover:text-primary"
                  : "text-foreground/80 hover:text-primary"
            }`}
          >
            {t.level === 2 ? `${faNum(i + 1)}. ` : "• "}{t.text}
          </a>
        </li>
      ))}
    </ol>
  );

  if (variant === "mobile") {
    return (
      <details className="mb-6 rounded-2xl border bg-card">
        <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-xs font-black text-foreground/90">
          <ListTree className="h-4 w-4 text-primary" /> فهرست مطالب
        </summary>
        <div className="px-3 pb-3">{items}</div>
      </details>
    );
  }

  return (
    <nav aria-label="فهرست مطالب" className="sticky top-24 rounded-2xl border bg-card p-4">
      <h2 className="mb-3 flex items-center gap-2 text-xs font-black text-foreground/90">
        <ListTree className="h-4 w-4 text-primary" /> فهرست مطالب
      </h2>
      {items}
    </nav>
  );
}
