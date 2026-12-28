import type { Metadata } from "next";
import Link from "next/link";
import { db } from "@/lib/db";
import {
  breadcrumbJsonLd, faqJsonLd, serializeJsonLd, siteUrl,
} from "@/lib/seoJson";
import { isIndexableArticle, MIN_INDEXABLE_LISTINGS } from "@/server/seoIndexability";
import {
  featuredArticles, categoryRows, hotTagRows, popularArticles, articleCategories,
  articleTagCloud, mashhadStayScopes, khorasanStayCities, blogFaqs, listArticles,
} from "@/server/services/content";
import { readingMinutes } from "@/lib/articleText";
import {
  BlogArticleCard, ArticleCardMini, RowHeader, BlogPagination, BlogSearchForm,
  StayScopeChip, faArticleDate, type BlogArticleCardT,
} from "@/components/blog/blogShared";
import { faNum, faDate } from "@/lib/fa";
import {
  Sparkles, Tags, Compass, BookOpen, MapPinned, HelpCircle, Bath,
  CalendarDays, Eye, BedDouble, Home,
} from "lucide-react";

export const revalidate = 3600;

type SearchParamsT = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ searchParams }: { searchParams: SearchParamsT }): Promise<Metadata> {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  if (q) {
    return {
      title: { absolute: `جستجوی «${q}» در بلاگ ویلاسنتو` },
      robots: { index: false, follow: true },
    };
  }
  const published = await db.article.findMany({
    where: { isPublished: true },
    select: { content: true },
    take: 500,
  });
  const indexable = published.filter((article) => isIndexableArticle(article.content)).length >= MIN_INDEXABLE_LISTINGS;
  return {
    title: { absolute: "بلاگ ویلاسنتو | راهنمای سفر، زیارت و اجاره ویلا در مشهد" },
    description: "راهنمای سفر، زیارت و اجاره ویلا در مشهد و اطراف؛ تجربه‌های محلی ویلاسنتو از طرقبه و شاندیز تا بینالود و کوهسنگی، همراه با نکات اقامت و رزرو آنلاین.",
    alternates: { canonical: "/articles" },
    robots: { index: indexable, follow: true },
    openGraph: {
      title: "بلاگ ویلاسنتو",
      description: "راهنمای سفر، زیارت و اجاره ویلا در مشهد و اطراف؛ تجربه‌های محلی ویلاسنتو",
      url: siteUrl("/articles"),
      type: "website",
    },
  };
}

/** تبدیل ردیف سرویس به کارت بلاگ */
type CardRow = { id: string; title: string; slug: string; excerpt: string; coverUrl: string | null; isFeatured: boolean; viewCount: number; publishedAt: Date | null; content: string; category: { name: string; slug: string } | null };

function toCard(a: CardRow): BlogArticleCardT {
  return {
    id: a.id, title: a.title, slug: a.slug, excerpt: a.excerpt, coverUrl: a.coverUrl,
    isFeatured: a.isFeatured, viewCount: a.viewCount,
    publishedAt: a.publishedAt ? a.publishedAt.toISOString() : null,
    content: a.content, category: a.category,
  };
}

export default async function ArticlesIndexPage({ searchParams }: { searchParams: SearchParamsT }) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : 1) || 1);

  // ── حالت جستجو: لیست تخت + صفحه‌بندی (چیدمان مجله بدون صفحه‌بندی بی‌مفهوم است) ──
  if (q) {
    const res = await listArticles({ q, page, pageSize: 9 });
    const articles = res.items.map((a) => ({
      ...a,
      publishedAt: a.publishedAt
        ? typeof a.publishedAt === "string" ? a.publishedAt : a.publishedAt.toISOString()
        : null,
    })) as unknown as Array<{ id: string; title: string; slug: string; excerpt: string; coverUrl: string | null; isFeatured: boolean; category: { name: string; slug: string } | null; author: string; viewCount: number; publishedAt: string | null; content?: string }>;
    const breadcrumb = breadcrumbJsonLd([
      { name: "خانه", path: "/" },
      { name: "بلاگ ویلاسنتو", path: "/articles" },
      { name: `جستجوی «${q}»`, path: `/articles?q=${encodeURIComponent(q)}` },
    ]);
    return (
      <main className="mx-auto max-w-7xl px-4 py-8">
        <script id="vs-jsonld-articles-breadcrumb" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
        <nav className="mb-4 text-xs text-muted-foreground" aria-label="مسیر">
          <Link href="/" className="hover:text-primary">خانه</Link>
          <span className="mx-2">/</span>
          <Link href="/articles" className="hover:text-primary">بلاگ</Link>
          <span className="mx-2">/</span>
          <span>جستجو</span>
        </nav>
        <header className="mb-6 max-w-3xl">
          <h1 className="text-xl font-black md:text-2xl">نتایج جستجوی «{q}»</h1>
          <p className="mt-2 text-sm text-muted-foreground">{faNum(res.total)} مقاله در بلاگ ویلاسنتو پیدا شد.</p>
        </header>
        <div className="mb-8"><BlogSearchForm defaultValue={q} /></div>
        {articles.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            مقاله‌ای با این عبارت پیدا نشد؛ عبارت کوتاه‌تری مثل «طرقبه» یا «اجاره ویلا» را امتحان کنید.
          </p>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {articles.map((article) => (
              <Link
                key={article.id}
                href={"/article/" + encodeURIComponent(article.slug)}
                className="group flex flex-col overflow-hidden rounded-2xl border bg-card transition-all hover:border-primary/30 hover:shadow-md"
              >
                <div className="aspect-[16/9] overflow-hidden bg-muted">
                  {article.coverUrl && <img src={article.coverUrl} alt={article.title} loading="lazy" width={640} height={420} className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />}
                </div>
                <div className="flex flex-1 flex-col p-4">
                  {article.category && <span className="mb-2 w-fit rounded-full bg-primary/10 px-2.5 py-0.5 text-[10px] font-bold text-primary">{article.category.name}</span>}
                  <h2 className="text-sm font-bold leading-6 line-clamp-2 group-hover:text-primary">{article.title}</h2>
                  <p className="mt-1.5 text-xs leading-5 text-muted-foreground line-clamp-2">{article.excerpt}</p>
                  <div className="mt-auto flex items-center gap-3 pt-3 text-[11px] text-muted-foreground">
                    {article.publishedAt && <span className="flex items-center gap-1"><CalendarDays className="h-3 w-3" /> {faDate(article.publishedAt.slice(0, 10))}</span>}
                    <span className="flex items-center gap-1"><Eye className="h-3 w-3" /> {faNum(article.viewCount)}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
        <BlogPagination basePath={`/articles?q=${encodeURIComponent(q)}`} page={res.page} totalPages={res.totalPages} />
      </main>
    );
  }

  // ── چیدمان مجله ──
  const [featured, catRows, tagRows, popular, categories, tagCloud, mashhadScopes, khorasanCities, faqs, encyclopediaRow] = await Promise.all([
    featuredArticles(5),
    categoryRows(),
    hotTagRows(),
    popularArticles(5),
    articleCategories(),
    articleTagCloud(),
    mashhadStayScopes(),
    khorasanStayCities(),
    blogFaqs(),
    categoryRows().then((rows) => rows.find((r) => r.slug === "travel-encyclopedia")),
  ]);

  const breadcrumb = breadcrumbJsonLd([
    { name: "خانه", path: "/" },
    { name: "بلاگ ویلاسنتو", path: "/articles" },
  ]);
  const faqLd = faqs.length >= 3 ? faqJsonLd(faqs.map((f) => ({ question: f.question, answer: f.answer }))) : null;

  const featuredCards = featured.map(toCard);
  const [first, ...rest] = featuredCards;
  const totalArticles = categories.reduce((sum, c) => sum + c._count.articles, 0);

  return (
    <main className="mx-auto max-w-7xl px-4 py-8">
      <script id="vs-jsonld-articles-breadcrumb" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
      {faqLd && <script id="vs-jsonld-faq" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqLd) }} />}

      <nav className="mb-4 text-xs text-muted-foreground" aria-label="مسیر">
        <Link href="/" className="hover:text-primary">خانه</Link>
        <span className="mx-2">/</span>
        <span>بلاگ</span>
      </nav>

      {/* ۱) سرصفحه بلاگ */}
      <header className="mb-8 overflow-hidden rounded-3xl border bg-gradient-to-bl from-primary/10 via-card to-card p-6 md:p-8">
        <div className="flex flex-col items-start justify-between gap-5 lg:flex-row lg:items-center">
          <div className="max-w-2xl">
            <h1 className="flex items-center gap-2 text-2xl font-black md:text-3xl">
              <BookOpen className="h-6 w-6 text-primary" />
              بلاگ ویلاسنتو
            </h1>
            <p className="mt-3 text-sm leading-7 text-muted-foreground md:text-[15px]">
              راهنمای سفر، زیارت و اجاره ویلا در مشهد و اطراف؛ تجربه‌های محلی ویلاسنتو
              از جاهای دیدنی مشهد و طرقبه و شاندیز تا بینالود، کوهسنگی و نکات اقامت و رزرو اقامتگاه.
            </p>
            {totalArticles > 0 && (
              <p className="mt-2 text-xs font-bold text-primary/80">{faNum(totalArticles)} مقاله منتشرشده در {faNum(categories.filter((c) => c._count.articles > 0).length)} دسته‌بندی</p>
            )}
          </div>
          <BlogSearchForm />
        </div>
      </header>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          {/* ۲) مقالات منتخب */}
          {first && (
            <section className="mb-10" aria-label="مقالات منتخب">
              <RowHeader title="منتخب و جدیدترین‌ها" icon={<Sparkles className="h-5 w-5 text-primary" />} />
              <div className="grid gap-4 md:grid-cols-2">
                {/* کارت بزرگ اول */}
                <Link href={"/article/" + encodeURIComponent(first.slug)} className="group md:col-span-2 overflow-hidden rounded-2xl border bg-card transition-all hover:border-primary/30 hover:shadow-md">
                  <div className="grid md:grid-cols-2">
                    <div className="aspect-[16/9] overflow-hidden bg-muted md:aspect-auto md:min-h-[260px]">
                      {first.coverUrl && <img src={first.coverUrl} alt={first.title} className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />}
                    </div>
                    <div className="flex flex-col justify-center p-5">
                      {first.category && <span className="mb-2 w-fit rounded-full bg-primary/10 px-2.5 py-0.5 text-[10px] font-bold text-primary">{first.category.name}</span>}
                      <h3 className="text-base font-black leading-7 md:text-lg group-hover:text-primary transition-colors">{first.title}</h3>
                      <p className="mt-2 text-xs leading-6 text-muted-foreground line-clamp-3 md:text-[13px]">{first.excerpt}</p>
                      <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                        {first.content && <span className="flex items-center gap-1"><Eye className="h-3 w-3" /> {faNum(readingMinutes(first.content))} دقیقه مطالعه</span>}
                        <span>{faArticleDate(first.publishedAt)}</span>
                      </div>
                    </div>
                  </div>
                </Link>
                {rest.slice(0, 4).map((a) => <BlogArticleCard key={a.id} a={a} />)}
              </div>
            </section>
          )}

          {/* ۳) بخش‌بندی بر اساس دسته‌بندی‌ها */}
          {catRows.map((row) => (
            <section key={row.id} className="mb-10" aria-label={row.name}>
              <RowHeader title={row.name} viewAllHref={`/articles/category/${row.slug}`} />
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {row.articles.slice(0, 3).map((a) => <BlogArticleCard key={a.id} a={toCard(a)} />)}
              </div>
            </section>
          ))}

          {/* ۴) ردیف‌های تگ‌محور */}
          {tagRows.map((row) => (
            <section key={row.id} className="mb-10" aria-label={`مقالات ${row.name}`}>
              <RowHeader title={`#${row.name}`} viewAllHref={`/articles/tag/${row.slug}`} viewAllLabel="همه مقاله‌های این تگ" icon={<Tags className="h-4 w-4 text-primary" />} />
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {row.articles.map((a) => <BlogArticleCard key={a.id} a={toCard(a)} />)}
              </div>
            </section>
          ))}

          {/* ۵) دانشنامه سفر — استایل متمایز */}
          {encyclopediaRow && (
            <section className="mb-6 rounded-3xl border border-dashed border-primary/30 bg-primary/5 p-5" aria-label="دانشنامه سفر">
              <RowHeader title="دانشنامه سفر" viewAllHref={`/articles/category/${encyclopediaRow.slug}`} icon={<Compass className="h-5 w-5 text-primary" />} />
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {encyclopediaRow.articles.slice(0, 3).map((a) => <BlogArticleCard key={a.id} a={toCard(a)} />)}
              </div>
            </section>
          )}
        </div>

        {/* ۶) سایدبار (دسکتاپ) */}
        <aside className="space-y-6 lg:sticky lg:top-24 lg:self-start" aria-label="ابزارهای بلاگ">
          <section className="rounded-2xl border bg-card p-4">
            <h2 className="mb-3 text-sm font-black">دسته‌بندی‌ها</h2>
            <ul className="space-y-1.5">
              {categories.filter((c) => c._count.articles > 0).map((c) => (
                <li key={c.id}>
                  <Link href={`/articles/category/${c.slug}`} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-xs font-bold text-foreground/80 transition-colors hover:bg-primary/5 hover:text-primary">
                    <span>{c.name}</span>
                    <span className="text-[10px] font-normal text-muted-foreground">{faNum(c._count.articles)} مقاله</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          {tagCloud.length > 0 && (
            <section className="rounded-2xl border bg-card p-4">
              <h2 className="mb-3 text-sm font-black">تگ‌ها</h2>
              <div className="flex flex-wrap gap-1.5">
                {tagCloud.map((t) => (
                  <Link
                    key={t.id}
                    href={`/articles/tag/${t.slug}`}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${t.isHot ? "bg-primary/10 text-primary hover:bg-primary/20" : "bg-muted text-muted-foreground hover:text-primary"}`}
                  >
                    #{t.name}
                  </Link>
                ))}
              </div>
            </section>
          )}

          <section className="rounded-2xl border bg-card p-4">
            <h2 className="mb-3 text-sm font-black">محبوب‌ترین مقالات</h2>
            <div className="space-y-2.5">
              {popular.map((a) => <ArticleCardMini key={a.id} a={toCard(a)} />)}
            </div>
          </section>

          {/* CTA رزرو */}
          <section className="overflow-hidden rounded-2xl border border-primary/30 bg-gradient-to-bl from-primary/15 via-primary/5 to-card p-5 text-center">
            <BedDouble className="mx-auto mb-2 h-7 w-7 text-primary" />
            <h2 className="text-sm font-black">ویلای مناسب سفر مشهدت را رزرو کن</h2>
            <p className="mt-1.5 text-xs leading-6 text-muted-foreground">
              اقامتگاه‌های تأییدشده در مشهد، طرقبه و شاندیز؛ رزرو آنلاین با تقویم شمسی و قیمت شفاف.
            </p>
            <Link href="/stay/mashhad" className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-xs font-black text-primary-foreground transition-opacity hover:opacity-90">
              <Home className="h-3.5 w-3.5" /> دیدن اقامتگاه‌های مشهد
            </Link>
          </section>
        </aside>
      </div>

      {/* ۷) بلوک‌های سئوی پایین صفحه */}
      <section className="mt-12 rounded-3xl border bg-card p-5 md:p-7" aria-label="اجاره ویلا در مناطق مشهد">
        <h2 className="mb-1.5 flex items-center gap-2 text-base font-black md:text-lg">
          <MapPinned className="h-5 w-5 text-primary" />
          اجاره ویلا در محبوب‌ترین مناطق مشهد
        </h2>
        <p className="mb-4 text-xs leading-6 text-muted-foreground">
          تعداد اقامتگاه‌ها به‌صورت زنده از پایگاه‌داده ویلاسنتو خوانده می‌شود؛ روی هر منطقه بزنید تا اقامتگاه‌های قابل رزرو همان محدوده را ببینید.
        </p>
        <div className="flex flex-wrap gap-2">
          {mashhadScopes.map((s) => <StayScopeChip key={s.href} name={s.name} href={s.href} count={s.count} />)}
        </div>

        <h2 className="mb-1.5 mt-8 flex items-center gap-2 text-base font-black md:text-lg">
          <MapPinned className="h-5 w-5 text-primary" />
          شهرهای پر بازدید خراسان رضوی
        </h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {khorasanCities.map((s) => <StayScopeChip key={s.href} name={s.name} href={s.href} count={s.count} />)}
        </div>
      </section>

      <section className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" aria-label="معرفی بلاگ ویلاسنتو">
        <div className="rounded-3xl border bg-card p-5 md:p-7">
          <h2 className="mb-3 text-base font-black md:text-lg">اجاره ویلا و اقامتگاه در مشهد با ویلاسنتو</h2>
          <div className="space-y-3 text-[13px] leading-8 text-muted-foreground">
            <p>
              مشهد، پایتخت معنوی ایران، هر سال میزبان میلیون‌ها زائر و مسافر است؛ از کوچه‌های نزدیک حرم مطهر رضوی
              تا بلوار وکیل‌آباد پرتردد و مناطق سرسبز طرقبه و شاندیز در دامنه‌های بینالود. پیدا کردن اقامتی که
              هم از مراکز زیارتی نزدیک باشد، هم برای خانواده آرامش داشته باشد، مهم‌ترین تصمیم سفر است.
            </p>
            <p>
              در بلاگ ویلاسنتو تجربه‌های محلی ما را بخوانید: راهنمای کامل <Link href="/city/mashhad" className="font-bold text-primary underline decoration-primary/30 underline-offset-4">املاک و اقامتگاه‌های مشهد</Link>،
              راهنمای رزرو آنلاین ویلا، مقایسه مناطق شهر و سفرهای یک‌روزه به نیشابور و بینالود. همه راهنماها با
              لینک مستقیم به <Link href="/stay" className="font-bold text-primary underline decoration-primary/30 underline-offset-4">اقامتگاه‌های قابل رزرو</Link> همراه‌اند
              تا از خواندن به رزرو فقط یک کلیک فاصله باشد.
            </p>
          </div>
        </div>
        <div className="rounded-3xl border bg-card p-5 md:p-7">
          <h2 className="mb-3 flex items-center gap-2 text-base font-black md:text-lg">
            <Bath className="h-5 w-5 text-primary" />
            چرا ویلا به جای هتل در مشهد؟
          </h2>
          <ul className="space-y-2.5 text-[13px] leading-7 text-muted-foreground">
            <li className="flex gap-2"><span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" /> برای خانواده‌ها، هزینه چند اتاق هتل با یک ویلای کامل چند برابر است؛ آشپزخانه و پارکینگ هم در کنارش هست.</li>
            <li className="flex gap-2"><span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" /> حریم خصوصی کامل: مهمانی خانوادگی و بازی کودکان بدون محدودیت لابی هتل.</li>
            <li className="flex gap-2"><span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" /> در طرقبه و شاندیز، اقامتگاه‌ها چشم‌انداز کوه و هوای خنک دارند — چیزی که در مرکز شهر پیدا نمی‌کنید.</li>
            <li className="flex gap-2"><span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" /> رزرو آنلاین با تقویم شمسی و قیمت شفاف؛ بدون واسطه‌گری تلفنی و ریسک لغو لحظه‌آخری.</li>
            <li className="flex gap-2"><span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" /> برای اقامت‌های بلندمدت زیارتی، اجاره ویلا به‌مراتب اقتصادی‌تر از اتاق روزانه است.</li>
          </ul>
        </div>
      </section>

      {faqs.length >= 3 && (
        <section className="mt-8 rounded-3xl border bg-card p-5 md:p-7" aria-label="سوالات متداول بلاگ">
          <h2 className="mb-4 flex items-center gap-2 text-base font-black md:text-lg">
            <HelpCircle className="h-5 w-5 text-primary" />
            سوالات متداول
          </h2>
          <div className="space-y-2">
            {faqs.map((f) => (
              <details key={f.id} className="group rounded-xl border bg-background/50 px-4 py-3">
                <summary className="cursor-pointer list-none text-sm font-bold leading-7">{f.question}</summary>
                <p className="mt-2 text-xs leading-7 text-muted-foreground">{f.answer}</p>
              </details>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
