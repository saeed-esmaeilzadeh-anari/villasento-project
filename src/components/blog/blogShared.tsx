/**
 * اجزای مشترک بلاگ ویلاسنتو — چیدمان مجله سفر (الگو: بلاگ ویلاریو + مضمون مشهد).
 * بدون "use client" — همه server-safe هستند و در صفحات SSR استفاده می‌شوند.
 */

import Link from "next/link";
import { faNum, faDate } from "@/lib/fa";
import { readingMinutes } from "@/lib/articleText";
import { Newspaper, Clock3, Eye, CalendarDays, ChevronLeft, MapPin } from "lucide-react";

export type BlogArticleCardT = {
  id: string; title: string; slug: string; excerpt: string; coverUrl: string | null;
  isFeatured?: boolean; viewCount?: number; publishedAt: string | Date | null; content?: string;
  category?: { name: string; slug: string } | null;
};

export function articleHref(slug: string): string {
  return `/article/${encodeURIComponent(slug)}`;
}

export function faArticleDate(publishedAt: string | Date | null): string {
  if (!publishedAt) return "—";
  const iso = typeof publishedAt === "string" ? publishedAt.slice(0, 10) : publishedAt.toISOString().slice(0, 10);
  return faDate(iso);
}

/** کارت استاندارد مقاله — تصویر 16:9، عنوان، خلاصه، تاریخ شمسی، زمان مطالعه، دسته */
export function BlogArticleCard({ a, priority = false }: { a: BlogArticleCardT; priority?: boolean }) {
  const minutes = a.content ? readingMinutes(a.content) : null;
  return (
    <Link
      href={articleHref(a.slug)}
      className="group flex flex-col overflow-hidden rounded-2xl border bg-card transition-all hover:border-primary/30 hover:shadow-md"
    >
      <div className="aspect-[16/9] overflow-hidden bg-muted">
        {a.coverUrl ? (
          <img
            src={a.coverUrl}
            alt={a.title}
            loading={priority ? "eager" : "lazy"}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-muted-foreground/40"><Newspaper className="h-8 w-8" /></span>
        )}
      </div>
      <div className="flex flex-1 flex-col p-4">
        {a.category && (
          <Link
            href={`/articles/category/${a.category.slug}`}
            className="mb-2 w-fit rounded-full bg-primary/10 px-2.5 py-0.5 text-[10px] font-bold text-primary hover:bg-primary/20"
          >
            {a.category.name}
          </Link>
        )}
        <h3 className="text-sm font-bold leading-6 line-clamp-2 transition-colors group-hover:text-primary">{a.title}</h3>
        <p className="mt-1.5 text-xs leading-5 text-muted-foreground line-clamp-2">{a.excerpt}</p>
        <div className="mt-auto flex flex-wrap items-center gap-3 pt-3 text-[11px] text-muted-foreground">
          {minutes && <span className="flex items-center gap-1"><Clock3 className="h-3 w-3" /> {faNum(minutes)} دقیقه مطالعه</span>}
          <span className="flex items-center gap-1"><CalendarDays className="h-3 w-3" /> {faArticleDate(a.publishedAt)}</span>
          {typeof a.viewCount === "number" && <span className="flex items-center gap-1"><Eye className="h-3 w-3" /> {faNum(a.viewCount)}</span>}
        </div>
      </div>
    </Link>
  );
}

/** کارت کوچک افقی برای سایدبار و لیست‌های فشرده */
export function ArticleCardMini({ a }: { a: BlogArticleCardT }) {
  const minutes = a.content ? readingMinutes(a.content) : null;
  return (
    <Link href={articleHref(a.slug)} className="group flex gap-3 rounded-xl border bg-card p-2.5 transition-colors hover:border-primary/30">
      <span className="h-16 w-24 shrink-0 overflow-hidden rounded-lg bg-muted">
        {a.coverUrl && <img src={a.coverUrl} alt={a.title} loading="lazy" className="h-full w-full object-cover" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-bold leading-5 line-clamp-2 transition-colors group-hover:text-primary">{a.title}</span>
        <span className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground">
          {minutes && <span className="flex items-center gap-1"><Clock3 className="h-3 w-3" /> {faNum(minutes)} دقیقه</span>}
          {typeof a.viewCount === "number" && <span className="flex items-center gap-1"><Eye className="h-3 w-3" /> {faNum(a.viewCount)}</span>}
        </span>
      </span>
    </Link>
  );
}

/** سرصفحه هر ردیف مجله با دکمه «نمایش همه» */
export function RowHeader({ title, viewAllHref, viewAllLabel = "نمایش همه", icon }: {
  title: string; viewAllHref?: string; viewAllLabel?: string; icon?: React.ReactNode;
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-base font-black md:text-lg">
        {icon}
        {title}
      </h2>
      {viewAllHref && (
        <Link href={viewAllHref} className="flex shrink-0 items-center gap-1 text-xs font-bold text-primary hover:underline">
          {viewAllLabel}
          <ChevronLeft className="h-3.5 w-3.5" />
        </Link>
      )}
    </div>
  );
}

/** صفحه‌بندی لینک‌محور (SSR-friendly) */
export function BlogPagination({ basePath, page, totalPages }: { basePath: string; page: number; totalPages: number }) {
  if (totalPages <= 1) return null;
  const sep = basePath.includes("?") ? "&" : "?";
  const pageHref = (n: number) => `${basePath}${sep}page=${n}`;
  const pages = Array.from({ length: totalPages }, (_, i) => i + 1);
  return (
    <nav className="mt-8 flex flex-wrap items-center justify-center gap-1.5" aria-label="صفحه‌بندی">
      {page > 1 && (
        <Link href={pageHref(page - 1)} className="rounded-lg border px-3 py-2 text-xs font-bold hover:border-primary/40">قبلی</Link>
      )}
      {pages.map((n) => (
        <Link
          key={n}
          href={pageHref(n)}
          aria-current={n === page ? "page" : undefined}
          className={`min-w-9 rounded-lg px-3 py-2 text-center text-xs font-bold ${n === page ? "bg-primary text-primary-foreground" : "border hover:border-primary/40"}`}
        >
          {faNum(n)}
        </Link>
      ))}
      {page < totalPages && (
        <Link href={pageHref(page + 1)} className="rounded-lg border px-3 py-2 text-xs font-bold hover:border-primary/40">بعدی</Link>
      )}
    </nav>
  );
}

/** فرم جستجوی مقالات — GET ساده، بدون نیاز به جاوااسکریپت */
export function BlogSearchForm({ defaultValue = "", action = "/articles" }: { defaultValue?: string; action?: string }) {
  return (
    <form action={action} method="get" role="search" className="relative w-full max-w-xl">
      <input type="hidden" name="view" value="search" />
      <Newspaper className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground pointer-events-none" aria-hidden />
      <input
        type="search"
        name="q"
        defaultValue={defaultValue}
        placeholder="جستجو در مقالات بلاگ…"
        aria-label="جستجوی مقالات"
        className="w-full rounded-2xl border bg-card py-3 pl-4 pr-9 text-sm shadow-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/50"
      />
    </form>
  );
}

/** بلوک مقصد با تعداد واقعی اقامتگاه — «طرقبه — N اقامتگاه» */
export function StayScopeChip({ name, href, count }: { name: string; href: string; count: number }) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-1.5 rounded-xl border bg-card px-3 py-2 text-xs font-bold transition-colors hover:border-primary/40 hover:text-primary"
    >
      <MapPin className="h-3.5 w-3.5 text-primary/70" />
      {name}
      <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground group-hover:text-primary/80">
        {faNum(count)} اقامتگاه
      </span>
    </Link>
  );
}
