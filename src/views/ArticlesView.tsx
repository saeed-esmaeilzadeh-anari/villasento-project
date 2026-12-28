"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import Link from "next/link";
import { useSeo } from "@/lib/seo";
import { isIndexableArticle } from "@/lib/seoText";
import { faNum, faDate } from "@/lib/fa";
import { parseArticle, readingMinutes } from "@/lib/articleText";
import { EmptyState } from "@/components/site/misc";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ArticleBody } from "@/components/blog/ArticleBody";
import { ArticleToc } from "@/components/blog/ArticleToc";
import { ShareRow } from "@/components/blog/ShareRow";
import { SuggestedStays } from "@/components/blog/SuggestedStays";
import { Search, Newspaper, ChevronLeft, ChevronRight, Eye, CalendarDays, Clock3, UserRound } from "lucide-react";
import { useState } from "react";

type ArticleListItem = {
  id: string; title: string; slug: string; excerpt: string; coverUrl: string | null;
  category: { name: string; slug: string } | null;
  author: string; viewCount: number; publishedAt: string | null;
};

export type ArticleDetailT = {
  id: string; title: string; slug: string; excerpt: string; content: string;
  coverUrl: string | null; viewCount: number; publishedAt: string | null; updatedAt: string | Date;
  authorName: string; tags: string;
  isFeatured?: boolean;
  category: { name: string; slug: string } | null;
  tagsList: { name: string; slug: string }[];
  prev: { title: string; slug: string } | null;
  next: { title: string; slug: string } | null;
  suggestedStays: { id: string; slug: string | null; title: string; image: string | null; basePrice: number; bedrooms: number; capacity: number; locationLabel: string }[];
  related: { id: string; title: string; slug: string; excerpt: string; coverUrl: string | null; publishedAt: string | null }[];
};

export function ArticlesView() {
  const [q, setQ] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [page, setPage] = useState(1);

  const { data, isLoading } = useQuery({
    queryKey: ["articles", q, categoryId, page],
    queryFn: () => api.get<{ items: ArticleListItem[]; total: number; totalPages: number; categories: { id: string; name: string; slug: string; _count: { articles: number } }[] }>(`/api/articles?q=${encodeURIComponent(q)}&categoryId=${categoryId}&page=${page}`),
  });

  useSeo({
    title: "بلاگ ویلاسنتو | راهنمای سفر، زیارت و اجاره ویلا در مشهد",
    description: "راهنمای سفر، زیارت و اجاره ویلا در مشهد و اطراف؛ تجربه‌های محلی ویلاسنتو.",
    path: "/articles",
  });

  return (
    <div className="vs-articles-page mx-auto max-w-7xl px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-xl font-black flex items-center gap-2"><Newspaper className="h-5 w-5 text-primary" /> بلاگ ویلاسنتو</h1>
          <p className="text-xs text-muted-foreground mt-1.5">راهنمای سفر، زیارت و اجاره ویلا در مشهد و اطراف</p>
        </div>
        <div className="relative w-full md:w-72">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pr-9" placeholder="جستجو در مقالات…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
      </div>

      {/* categories */}
      <div className="flex flex-wrap gap-2 mb-6">
        <button
          onClick={() => { setCategoryId(""); setPage(1); }}
          className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${!categoryId ? "bg-primary text-primary-foreground" : "border hover:border-primary/40"}`}
        >
          همه
        </button>
        {(data?.categories ?? []).map((c) => (
          <button
            key={c.id}
            onClick={() => { setCategoryId(c.id); setPage(1); }}
            className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${categoryId === c.id ? "bg-primary text-primary-foreground" : "border hover:border-primary/40"}`}
          >
            {c.name} <span className="opacity-60">({faNum(c._count.articles)})</span>
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="grid gap-5 md:grid-cols-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-72 rounded-2xl" />)}</div>
      ) : (data?.items.length ?? 0) === 0 ? (
        <EmptyState icon={<Newspaper className="h-12 w-12" />} title="مقاله‌ای یافت نشد" />
      ) : (
        <>
          <div className="grid gap-5 md:grid-cols-3">
            {data!.items.map((a) => (
              <Link key={a.id} href={`/article/${a.slug}`} className="group rounded-2xl border bg-card overflow-hidden hover:border-primary/30 hover:shadow-md transition-all flex flex-col">
                <div className="aspect-[16/9] bg-muted overflow-hidden">
                  {a.coverUrl && <img src={a.coverUrl} alt={a.title} loading="lazy" className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500" />}
                </div>
                <div className="p-4 flex flex-col flex-1">
                  {a.category && <Badge variant="outline" className="text-[10px] w-fit mb-2">{a.category.name}</Badge>}
                  <h2 className="font-bold text-sm leading-6 line-clamp-2 group-hover:text-primary transition-colors">{a.title}</h2>
                  <p className="text-xs text-muted-foreground line-clamp-2 mt-1.5 leading-5">{a.excerpt}</p>
                  <div className="flex items-center gap-3 text-[11px] text-muted-foreground mt-auto pt-3">
                    <span className="flex items-center gap-1"><CalendarDays className="h-3 w-3" /> {a.publishedAt ? faDate(a.publishedAt.slice(0, 10)) : "—"}</span>
                    <span className="flex items-center gap-1"><Eye className="h-3 w-3" /> {faNum(a.viewCount)}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
          {(data!.totalPages ?? 1) > 1 && (
            <div className="flex justify-center gap-1.5 mt-8">
              {Array.from({ length: data!.totalPages }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  onClick={() => setPage(n)}
                  className={`w-9 h-9 rounded-lg text-xs font-bold ${n === page ? "bg-primary text-primary-foreground" : "border hover:border-primary/40"}`}
                  aria-label={`صفحه ${faNum(n)}`}
                >
                  {faNum(n)}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function ArticleView({ slug, initialData, suppressJsonLd }: { slug: string; initialData?: ArticleDetailT | null; suppressJsonLd?: boolean }) {
  const { data: a, isLoading, error } = useQuery({
    queryKey: ["article", slug],
    queryFn: () => api.get<ArticleDetailT>(`/api/articles/${slug}`),
    initialData,
    staleTime: 60 * 1000,
  });

  useSeo({
    title: a ? `${a.title} | بلاگ ویلاسنتو` : "مقاله | ویلاسنتو",
    description: a?.excerpt,
    path: `/article/${slug}`,
    image: a?.coverUrl ?? null,
    noIndex: !!error || !isIndexableArticle(a?.content),
    jsonLd: a && !suppressJsonLd ? {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: a.title,
      description: a.excerpt,
      image: a.coverUrl ?? undefined,
      ...(a.publishedAt ? { datePublished: a.publishedAt } : {}),
      ...(a.updatedAt ? { dateModified: a.updatedAt } : {}),
      author: {
        "@type": a.authorName === "تحریریه ویلاسنتو" ? "Organization" : "Person",
        name: a.authorName,
      },
      publisher: { "@type": "Organization", name: "ویلاسنتو" },
    } : null,
  });

  if (isLoading) {
    return <div className="mx-auto max-w-3xl px-4 py-10"><Skeleton className="h-64 rounded-2xl" /></div>;
  }
  if (error || !a) {
    return (
      <div className="mx-auto max-w-md px-4 py-24 text-center">
        <EmptyState icon={<Newspaper className="h-12 w-12" />} title="مقاله یافت نشد" action={<Button asChild><Link href="/articles">همه مقالات</Link></Button>} />
      </div>
    );
  }

  const { toc, blocks } = parseArticle(a.content);
  const minutes = readingMinutes(a.content);
  const articleHref = `/article/${encodeURIComponent(a.slug)}`;

  return (
    <article className="mx-auto max-w-7xl px-4 py-8">
      {/* بردکرامب: خانه ← بلاگ ← دسته ← عنوان */}
      <nav className="mb-5 text-xs text-muted-foreground" aria-label="مسیر">
        <Link href="/" className="hover:text-primary">خانه</Link>
        <span className="mx-2">/</span>
        <Link href="/articles" className="hover:text-primary">بلاگ</Link>
        {a.category && (
          <>
            <span className="mx-2">/</span>
            <Link href={`/articles/category/${a.category.slug}`} className="hover:text-primary">{a.category.name}</Link>
          </>
        )}
        <span className="mx-2">/</span>
        <span className="text-foreground line-clamp-1">{a.title}</span>
      </nav>

      {/* کاور بزرگ */}
      {a.coverUrl && (
        <img src={a.coverUrl} alt={a.title} className="mb-6 w-full aspect-[16/8] object-cover rounded-3xl border" />
      )}

      {/* عنوان + متا خط */}
      <header className="mx-auto max-w-3xl">
        <h1 className="text-xl font-black leading-9 md:text-2xl md:leading-10">{a.title}</h1>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><UserRound className="h-3.5 w-3.5" /> {a.authorName}</span>
          {a.publishedAt && (
            <time dateTime={a.publishedAt} className="flex items-center gap-1.5">
              <CalendarDays className="h-3.5 w-3.5" /> {faDate(a.publishedAt.slice(0, 10))}
            </time>
          )}
          <span className="flex items-center gap-1.5"><Clock3 className="h-3.5 w-3.5" /> {faNum(minutes)} دقیقه مطالعه</span>
          <span className="flex items-center gap-1.5"><Eye className="h-3.5 w-3.5" /> {faNum(a.viewCount)} بازدید</span>
          {a.category && (
            <Link href={`/articles/category/${a.category.slug}`} className="rounded-full bg-primary/10 px-2.5 py-1 font-bold text-primary hover:bg-primary/20">
              {a.category.name}
            </Link>
          )}
        </div>
        {a.tagsList.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {a.tagsList.map((t) => (
              <Link
                key={t.slug}
                href={`/articles/tag/${t.slug}`}
                className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-bold text-muted-foreground transition-colors hover:text-primary"
              >
                #{t.name}
              </Link>
            ))}
          </div>
        )}
      </header>

      {/* بدنه + فهرست مطالب */}
      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="min-w-0">
          {/* TOC موبایل — آکاردئون */}
          <div className="lg:hidden"><ArticleToc toc={toc} variant="mobile" /></div>

          <div className="mx-auto max-w-3xl">
            <ArticleBody blocks={blocks} />

            {/* اقامتگاه‌های پیشنهادی */}
            <SuggestedStays stays={a.suggestedStays} />

            {/* اشتراک‌گذاری */}
            <div className="my-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card p-4">
              <ShareRow title={a.title} />
            </div>
          </div>
        </div>

        {/* TOC دسکتاپ — چسبان در سایدبار */}
        <aside className="hidden lg:block" aria-label="فهرست مطالب">
          <ArticleToc toc={toc} variant="desktop" />
        </aside>
      </div>

      {/* مقاله قبلی / بعدی */}
      {(a.prev || a.next) && (
        <nav className="mx-auto mt-10 grid max-w-4xl gap-3 sm:grid-cols-2" aria-label="مقالات همسایه">
          {a.next && (
            <Link href={`/article/${encodeURIComponent(a.next.slug)}`} className="group flex items-center gap-3 rounded-2xl border bg-card p-4 transition-colors hover:border-primary/30">
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0">
                <span className="block text-[10px] text-muted-foreground">مقاله قبلی</span>
                <span className="block text-xs font-bold leading-6 line-clamp-2 group-hover:text-primary">{a.next.title}</span>
              </span>
            </Link>
          )}
          {a.prev && (
            <Link href={`/article/${encodeURIComponent(a.prev.slug)}`} className="group flex items-center justify-end gap-3 rounded-2xl border bg-card p-4 text-left transition-colors hover:border-primary/30">
              <span className="min-w-0">
                <span className="block text-[10px] text-muted-foreground">مقاله بعدی</span>
                <span className="block text-xs font-bold leading-6 line-clamp-2 group-hover:text-primary">{a.prev.title}</span>
              </span>
              <ChevronLeft className="h-4 w-4 shrink-0 text-muted-foreground" />
            </Link>
          )}
        </nav>
      )}

      {/* مقالات مرتبط */}
      {a.related.length > 0 && (
        <section className="mx-auto mt-10 max-w-5xl">
          <h2 className="mb-4 text-base font-black">مقالات مرتبط</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {a.related.slice(0, 3).map((r) => (
              <Link key={r.id} href={`/article/${encodeURIComponent(r.slug)}`} className="group flex flex-col overflow-hidden rounded-2xl border bg-card p-3 transition-colors hover:border-primary/30">
                <span className="mb-2 block aspect-[16/9] overflow-hidden rounded-xl bg-muted">
                  {r.coverUrl && <img src={r.coverUrl} alt={r.title} loading="lazy" className="h-full w-full object-cover" />}
                </span>
                <span className="text-xs font-bold leading-6 line-clamp-2 group-hover:text-primary transition-colors">{r.title}</span>
                <span className="mt-1 text-[10px] text-muted-foreground">{r.publishedAt ? faDate(r.publishedAt.slice(0, 10)) : ""}</span>
              </Link>
            ))}
          </div>
          <div className="mt-4 text-center">
            <Button asChild variant="outline"><Link href="/articles">همه مقالات بلاگ</Link></Button>
          </div>
        </section>
      )}
    </article>
  );
}
