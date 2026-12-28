import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { db } from "@/lib/db";
import { breadcrumbJsonLd, serializeJsonLd, siteUrl } from "@/lib/seoJson";
import { articleCategoryBySlug, listArticles } from "@/server/services/content";
import { isIndexableArticle, MIN_INDEXABLE_LISTINGS } from "@/server/seoIndexability";
import { BlogArticleCard, BlogPagination, BlogSearchForm } from "@/components/blog/blogShared";
import { faNum } from "@/lib/fa";
import { Newspaper } from "lucide-react";

export const revalidate = 1800;

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const category = await articleCategoryBySlug(slug);
  if (!category) return { title: "دسته یافت نشد", robots: { index: false, follow: false } };
  const publishedCount = await db.article.count({ where: { isPublished: true, categoryId: category.id } });
  const indexable =
    publishedCount >= MIN_INDEXABLE_LISTINGS &&
    (await db.article.findMany({ where: { isPublished: true, categoryId: category.id }, select: { content: true }, take: 3 }))
      .every((a) => isIndexableArticle(a.content));
  const title = { absolute: `مقالات ${category.name} | بلاگ ویلاسنتو` };
  const description = `مقالات و راهنماهای «${category.name}» در بلاگ ویلاسنتو؛ تجربه‌های محلی سفر، زیارت و اجاره ویلا در مشهد و شهرهای اطراف با لینک مستقیم به اقامتگاه‌های قابل رزرو.`;
  return {
    title,
    description,
    alternates: { canonical: `/articles/category/${slug}` },
    robots: { index: indexable, follow: true },
    openGraph: { title, description, url: siteUrl(`/articles/category/${slug}`), type: "website" },
  };
}

export default async function ArticleCategoryPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const sp = await searchParams;
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : 1) || 1);

  const category = await articleCategoryBySlug(slug);
  if (!category) notFound();

  const res = await listArticles({ categoryId: category.id, page, pageSize: 12 });
  const breadcrumb = breadcrumbJsonLd([
    { name: "خانه", path: "/" },
    { name: "بلاگ ویلاسنتو", path: "/articles" },
    { name: category.name, path: `/articles/category/${slug}` },
  ]);

  return (
    <main className="mx-auto max-w-7xl px-4 py-8">
      <script id="vs-jsonld-category-breadcrumb" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
      <nav className="mb-4 text-xs text-muted-foreground" aria-label="مسیر">
        <Link href="/" className="hover:text-primary">خانه</Link>
        <span className="mx-2">/</span>
        <Link href="/articles" className="hover:text-primary">بلاگ</Link>
        <span className="mx-2">/</span>
        <span>{category.name}</span>
      </nav>

      <header className="mb-6 rounded-3xl border bg-gradient-to-bl from-primary/10 via-card to-card p-6">
        <h1 className="flex items-center gap-2 text-xl font-black md:text-2xl">
          <Newspaper className="h-5 w-5 text-primary" />
          مقالات دسته {category.name}
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-7 text-muted-foreground">
          راهنماهای «{category.name}» در بلاگ ویلاسنتو؛ مقالات مشهد‌محور با تجربه‌های محلی، نکات اقامت و لینک مستقیم به اقامتگاه‌های قابل رزرو همان منطقه. مجموعاً {faNum(res.total)} مقاله در این دسته منتشر شده است.
        </p>
        <div className="mt-4"><BlogSearchForm /></div>
      </header>

      {res.items.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          هنوز مقاله‌ای در این دسته منتشر نشده است.
        </p>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {res.items.map((a) => <BlogArticleCard key={a.id} a={{ ...a, content: undefined, publishedAt: a.publishedAt ? new Date(a.publishedAt).toISOString() : null }} />)}
        </div>
      )}
      <BlogPagination basePath={`/articles/category/${slug}`} page={res.page} totalPages={res.totalPages} />
    </main>
  );
}
