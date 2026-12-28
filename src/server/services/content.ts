import { db } from "@/lib/db";
import { ApiError, badRequest, forbidden, notFound } from "../http";
import { revalidatePath } from "next/cache";
import { audit } from "../audit";
import { isAdmin, type SafeUser } from "./properties";
import { STAY_WHERE } from "./stays";
import { regionWithDescendantsIds } from "./regions";
import { articleTagSlug } from "@/lib/articleTag";

/** تگ‌های داغ بلاگ ویلاسنتو (ردیف‌های مجله) — نام فارسی تگ‌های پرجستجو */
const HOT_TAG_NAMES = new Set(["طرقبه و شاندیز", "بینالود و اسکی", "اجاره ویلا در مشهد", "تفریحات خانوادگی مشهد"]);

// ───────────────────────── Articles ─────────────────────────

export async function listArticles(opts: { categoryId?: string; q?: string; page?: number; pageSize?: number; tagSlug?: string }) {
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(24, Math.max(1, opts.pageSize ?? 9));
  const where: Record<string, unknown> = { isPublished: true };
  if (opts.categoryId) where.categoryId = opts.categoryId;
  if (opts.tagSlug) {
    where.tagsOnArticles = { some: { tag: { slug: opts.tagSlug, } } };
  }
  if (opts.q) where.OR = [{ title: { contains: opts.q } }, { excerpt: { contains: opts.q } }];
  const [total, items] = await Promise.all([
    db.article.count({ where }),
    db.article.findMany({
      where,
      include: { category: { select: { name: true, slug: true } }, author: { select: { fullName: true } } },
      orderBy: { publishedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  return {
    items: items.map((a) => ({
      id: a.id, title: a.title, slug: a.slug, excerpt: a.excerpt, coverUrl: a.coverUrl,
      isFeatured: a.isFeatured,
      category: a.category, author: a.author?.fullName ?? "تحریریه ویلاسنتو",
      viewCount: a.viewCount, publishedAt: a.publishedAt,
    })),
    total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export type SuggestedStayT = {
  id: string; slug: string | null; title: string; image: string | null;
  basePrice: number; bedrooms: number; capacity: number; locationLabel: string;
};

/** اقامتگاه‌های پیشنهادی مقاله: اولویت با relatedPropertyIds، سپس تطبیق خودکار تگ/منطقه */
export async function suggestedStaysForArticle(a: {
  id: string; relatedPropertyIds: string; slug: string;
  tagSlugs: string[];
}): Promise<SuggestedStayT[]> {
  const staySelect = {
    id: true, slug: true, title: true, basePrice: true, bedrooms: true, capacity: true,
    city: { select: { name: true } },
    region: { select: { name: true, nameEn: true } },
    images: { orderBy: { sort: "asc" as const }, take: 1, select: { url: true } },
  } as const;
  const toCard = (rows: Array<Record<string, unknown>>): SuggestedStayT[] =>
    rows.map((p) => {
      const city = p.city as { name: string } | null;
      const region = p.region as { name: string; nameEn: string } | null;
      const images = p.images as { url: string }[];
      return {
        id: p.id as string, slug: (p.slug as string | null) ?? null, title: p.title as string,
        image: images[0]?.url ?? null, basePrice: p.basePrice as number,
        bedrooms: p.bedrooms as number, capacity: p.capacity as number,
        locationLabel: region?.name ?? city?.name ?? "مشهد",
      };
    });

  // 1) IDs ثبت‌شده توسط ویرایشگر مقاله
  const ids = a.relatedPropertyIds.split(",").map((s) => s.trim()).filter(Boolean);
  if (ids.length) {
    const rows = await db.property.findMany({
      where: { id: { in: ids }, ...STAY_WHERE },
      select: staySelect,
      take: 3,
    });
    if (rows.length) return toCard(rows as unknown as Array<Record<string, unknown>>);
  }
  // 2) تطبیق خودکار: تگ/نامک مقاله ↔ Region.nameEn (مثل torghabeh)
  const regionEns = [...new Set([a.slug, ...a.tagSlugs])];
  for (const nameEn of regionEns) {
    const regionIds = await regionWithDescendantsIds(nameEn).catch(() => [] as string[]);
    if (!regionIds.length) continue;
    const rows = await db.property.findMany({
      where: { ...STAY_WHERE, regionId: { in: regionIds } },
      select: staySelect,
      orderBy: [{ isFeatured: "desc" }, { viewCount: "desc" }],
      take: 3,
    });
    if (rows.length) return toCard(rows as unknown as Array<Record<string, unknown>>);
  }
  // 3) جای‌گزین: محبوب‌ترین اقامتگاه‌های مشهد، سپس کل پلتفرم
  const mashhad = await db.city.findFirst({ where: { name: "مشهد" }, select: { id: true } });
  const rows = await db.property.findMany({
    where: { ...STAY_WHERE, ...(mashhad ? { cityId: mashhad.id } : {}) },
    select: staySelect,
    orderBy: [{ isFeatured: "desc" }, { viewCount: "desc" }],
    take: 3,
  });
  if (rows.length) return toCard(rows as unknown as Array<Record<string, unknown>>);
  const anyRows = await db.property.findMany({
    where: { ...STAY_WHERE },
    select: staySelect,
    orderBy: [{ isFeatured: "desc" }, { viewCount: "desc" }],
    take: 3,
  });
  return toCard(anyRows as unknown as Array<Record<string, unknown>>);
}

export async function articleBySlug(slug: string, opts?: { countView?: boolean }) {
  const a = await db.article.findUnique({
    where: { slug },
    include: {
      category: { select: { name: true, slug: true } },
      author: { select: { fullName: true } },
      tagsOnArticles: { include: { tag: { select: { name: true, slug: true } } } },
    },
  });
  if (!a || !a.isPublished) throw notFound("مقاله یافت نشد");
  // SSR page render skips counting — the client API fetch records the real view
  if (opts?.countView !== false) {
    await db.article.update({ where: { id: a.id }, data: { viewCount: { increment: 1 } } }).catch(() => {});
  }
  const related = await db.article.findMany({
    where: { isPublished: true, id: { not: a.id }, ...(a.categoryId ? { categoryId: a.categoryId } : {}) },
    select: { id: true, title: true, slug: true, excerpt: true, coverUrl: true, publishedAt: true },
    orderBy: { publishedAt: "desc" },
    take: 4,
  });
  // مقاله قبلی/بعدی (بر اساس تاریخ انتشار)
  const publishedWhere = { isPublished: true } as const;
  const [prevArticle, nextArticle, suggestedStays] = await Promise.all([
    a.publishedAt
      ? db.article.findFirst({
          where: { ...publishedWhere, id: { not: a.id }, publishedAt: { gt: a.publishedAt } },
          select: { title: true, slug: true },
          orderBy: { publishedAt: "asc" },
        })
      : null,
    a.publishedAt
      ? db.article.findFirst({
          where: { ...publishedWhere, id: { not: a.id }, publishedAt: { lt: a.publishedAt } },
          select: { title: true, slug: true },
          orderBy: { publishedAt: "desc" },
        })
      : null,
    suggestedStaysForArticle({
      id: a.id, slug: a.slug,
      relatedPropertyIds: a.relatedPropertyIds,
      tagSlugs: a.tagsOnArticles.map((t) => t.tag.slug),
    }),
  ]);
  const m2mTags = a.tagsOnArticles.map((t) => ({ name: t.tag.name, slug: t.tag.slug }));
  const legacyTags = a.tags.split(",").map((t) => t.trim()).filter(Boolean);
  return {
    ...a,
    authorName: a.author?.fullName ?? "تحریریه ویلاسنتو",
    tagsList: m2mTags.length ? m2mTags : legacyTags.map((name) => ({ name, slug: articleTagSlug(name) })),
    prev: prevArticle,
    next: nextArticle,
    suggestedStays,
    related,
  };
}

export async function articleCategories() {
  return db.articleCategory.findMany({
    orderBy: { sort: "asc" },
    include: { _count: { select: { articles: { where: { isPublished: true } } } } },
  });
}

// ───────── Blog magazine (بلاگ ویلاسنتو) ─────────

const ARTICLE_CARD_SELECT = {
  id: true, title: true, slug: true, excerpt: true, coverUrl: true,
  isFeatured: true, viewCount: true, publishedAt: true,
  content: true, // برای محاسبه زمان مطالعه روی کارت‌ها
  category: { select: { name: true, slug: true } },
} as const;

/** مقالات منتخب برای ردیف بالای بلاگ (isFeatured، در صورت کمبود از جدیدترین‌ها پر می‌شود) */
export async function featuredArticles(take = 5) {
  const featured = await db.article.findMany({
    where: { isPublished: true, isFeatured: true },
    select: ARTICLE_CARD_SELECT,
    orderBy: [{ featuredAt: "desc" }, { publishedAt: "desc" }],
    take,
  });
  if (featured.length >= 3) return featured;
  const fill = await db.article.findMany({
    where: { isPublished: true, id: { notIn: featured.map((f) => f.id) } },
    select: ARTICLE_CARD_SELECT,
    orderBy: { publishedAt: "desc" },
    take: take - featured.length,
  });
  return [...featured, ...fill];
}

/** ردیف‌های دسته‌بندی: هر دسته با حداکثر ۴ مقاله منتشرشده */
export async function categoryRows() {
  const categories = await db.articleCategory.findMany({
    orderBy: { sort: "asc" },
    include: {
      _count: { select: { articles: { where: { isPublished: true } } } },
    },
  });
  const rows = await Promise.all(
    categories
      .filter((c) => c._count.articles > 0)
      .map(async (c) => ({
        id: c.id, name: c.name, slug: c.slug, count: c._count.articles,
        articles: await db.article.findMany({
          where: { isPublished: true, categoryId: c.id },
          select: ARTICLE_CARD_SELECT,
          orderBy: [{ publishedAt: "desc" }],
          take: 4,
        }),
      })),
  );
  return rows.filter((r) => r.articles.length > 0);
}

/** ردیف‌های تگ داغ: هر تگ با ۳ مقاله */
export async function hotTagRows() {
  const tags = await db.articleTag.findMany({ where: { isHot: true }, orderBy: { sort: "asc" } });
  const rows = await Promise.all(
    tags.map(async (t) => ({
      id: t.id, name: t.name, slug: t.slug,
      articles: await db.article.findMany({
        where: { isPublished: true, tagsOnArticles: { some: { tagId: t.id } } },
        select: ARTICLE_CARD_SELECT,
        orderBy: { publishedAt: "desc" },
        take: 3,
      }),
    })),
  );
  return rows.filter((r) => r.articles.length > 0);
}

/** محبوب‌ترین مقالات (بازدید) */
export async function popularArticles(take = 5) {
  return db.article.findMany({
    where: { isPublished: true },
    select: ARTICLE_CARD_SELECT,
    orderBy: { viewCount: "desc" },
    take,
  });
}

/** شمارش مقالات منتشرشده هر تگ (از جدول m2m) */
async function publishedCountByTag(): Promise<Map<string, number>> {
  const rows = await db.articleTagOnArticle.groupBy({
    by: ["tagId"],
    where: { article: { isPublished: true } },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.tagId, r._count._all]));
}

/** ابر تگ‌ها برای سایدبار */
export async function articleTagCloud() {
  const [tags, counts] = await Promise.all([
    db.articleTag.findMany({ orderBy: [{ isHot: "desc" }, { name: "asc" }] }),
    publishedCountByTag(),
  ]);
  return tags
    .map((t) => ({ id: t.id, name: t.name, slug: t.slug, isHot: t.isHot, count: counts.get(t.id) ?? 0 }))
    .filter((t) => t.count > 0);
}

export async function articleCategoryBySlug(slug: string) {
  const c = await db.articleCategory.findUnique({
    where: { slug },
    include: { _count: { select: { articles: { where: { isPublished: true } } } } },
  });
  return c && c._count.articles > 0 ? c : null;
}

export async function articleTagBySlug(slug: string) {
  const [t, counts] = await Promise.all([
    db.articleTag.findUnique({ where: { slug } }),
    publishedCountByTag(),
  ]);
  if (!t) return null;
  const count = counts.get(t.id) ?? 0;
  return count > 0 ? { ...t, _count: { articles: count } } : null;
}

export type StayScopeLink = { name: string; typeLabel: string; href: string; count: number };

/** «اجاره ویلا در محبوب‌ترین مناطق مشهد» — مقاصد واقعی با تعداد اقامتگاه واقعی */
export async function mashhadStayScopes(): Promise<StayScopeLink[]> {
  const county = await db.region.findFirst({ where: { nameEn: "mashhad-county", isActive: true }, select: { id: true } });
  const city = await db.city.findFirst({ where: { name: "مشهد" }, select: { id: true, name: true } });
  const regions = await db.region.findMany({
    where: { isActive: true, parentId: county?.id, type: { in: ["AREA", "CITY", "ROAD"] } },
    select: { name: true, nameEn: true, type: true },
    orderBy: [{ isFeatured: "desc" }, { sort: "asc" }, { name: "asc" }],
    take: 20,
  });
  // هم‌نام‌ها (مثلاً طرقبه AREA بلاگ + ردیف iran-city سایت) را یکی می‌کنیم؛ ترجیح با نامک تمیز
  const byName = new Map<string, typeof regions>();
  for (const r of regions) {
    const list = byName.get(r.name) ?? [];
    list.push(r);
    byName.set(r.name, list);
  }
  const deduped = [...byName.values()].map((list) =>
    list.find((r) => !r.nameEn.startsWith("iran-city-")) ?? list[0],
  );
  const links = await Promise.all(
    deduped.slice(0, 12).map(async (r) => {
      const ids = await regionWithDescendantsIds(r.nameEn).catch(() => [] as string[]);
      const count = ids.length
        ? await db.property.count({ where: { ...STAY_WHERE, regionId: { in: ids } } })
        : 0;
      const typeLabel = r.type === "CITY" ? "شهر" : r.type === "ROAD" ? "محور" : "منطقه";
      return { name: r.name, typeLabel, href: `/stay/${r.nameEn}`, count };
    }),
  );
  // کل شهر مشهد همیشه سر فهرست
  const mashhadCount = city
    ? await db.property.count({ where: { ...STAY_WHERE, cityId: city.id } })
    : 0;
  return [
    { name: city?.name ?? "مشهد", typeLabel: "شهر", href: "/stay/mashhad", count: mashhadCount },
    ...links,
  ];
}

/** «شهرهای پر بازدید خراسان رضوی» — شهرهای واقعی استان با تعداد اقامتگاه */
export async function khorasanStayCities(): Promise<StayScopeLink[]> {
  const province = await db.region.findFirst({ where: { nameEn: "razavi-khorasan", type: "PROVINCE" }, select: { id: true } });
  const cities = await db.region.findMany({
    where: { isActive: true, type: "CITY", provinceId: province?.id },
    select: { id: true, name: true, nameEn: true, sort: true },
  });
  // انتخاب منتخب: شهرهای شناخته‌شده سفر اول، بعد شهرهایی که اقامتگاه واقعی دارند
  const PREFERRED = ["مشهد", "نیشابور", "تربت حیدریه", "تربت جام", "سرخس", "قوچان", "چناران", "سبزوار", "کاشمر", "گناباد", "خواف", "فریمان", "کلات", "طرقبه", "شاندیز"];
  const byName = new Map<string, typeof cities>();
  for (const c of cities) {
    const list = byName.get(c.name) ?? [];
    list.push(c);
    byName.set(c.name, list);
  }
  type CityRow = (typeof cities)[number];
  const pick = (list: CityRow[]): CityRow => {
    // ترجیح: نامک لاتین تمیز به‌جای نامک iran-city-*
    return list.find((c) => !c.nameEn.startsWith("iran-city-")) ?? list[0];
  };
  const preferredCities = PREFERRED.map((n) => byName.get(n)).filter(Boolean).map((l) => pick(l!));
  const seen = new Set(preferredCities.map((c) => c.id));
  const rest = cities.filter((c) => !seen.has(c.id));
  const withCounts = await Promise.all(
    rest.map(async (c) => {
      const ids = await regionWithDescendantsIds(c.nameEn).catch(() => [] as string[]);
      const count = ids.length ? await db.property.count({ where: { ...STAY_WHERE, regionId: { in: ids } } }) : 0;
      return { ...c, count };
    }),
  );
  const fill = withCounts.filter((c) => c.count > 0).sort((a, b) => b.count - a.count).slice(0, 10 - preferredCities.length);
  const selected = [...preferredCities, ...fill].slice(0, 10);
  return Promise.all(
    selected.map(async (c) => {
      const ids = await regionWithDescendantsIds(c.nameEn).catch(() => [] as string[]);
      const count = ids.length ? await db.property.count({ where: { ...STAY_WHERE, regionId: { in: ids } } }) : 0;
      return { name: c.name, typeLabel: "شهر", href: `/region/${c.nameEn}`, count };
    }),
  );
}

/** سوالات متداول بلاگ از مدل واقعی Faq (اولویت دسته BLOG، جای‌گزین GENERAL) */
export async function blogFaqs() {
  const blog = await db.faq.findMany({ where: { isActive: true, category: "BLOG" }, orderBy: { sort: "asc" }, take: 8 });
  if (blog.length >= 6) return blog;
  const general = await db.faq.findMany({ where: { isActive: true, category: "GENERAL" }, orderBy: { sort: "asc" }, take: 10 });
  return [...blog, ...general].slice(0, 8);
}

// ───────── Admin CRUD ─────────
export async function adminArticles(user: SafeUser) {
  if (!isAdmin(user)) throw forbidden();
  return db.article.findMany({
    include: { category: { select: { name: true } }, author: { select: { fullName: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

function normalizeArticleSlug(raw: string): string {
  const slug = raw
    .normalize("NFC")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .trim()
    .toLocaleLowerCase("fa")
    .replace(/[\s_]+/g, "-")
    .replace(/[^\p{L}\p{N}\p{M}\u200c-]/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug) throw badRequest("نامک مقاله معتبر نیست");
  if (slug.length > 180) throw badRequest("طول نامک مقاله نباید بیشتر از ۱۸۰ نویسه باشد");
  return slug;
}

function isPrismaUniqueConflict(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    String((error as { code?: unknown }).code) === "P2002";
}

export async function upsertArticle(user: SafeUser, data: {
  id?: string; title: string; slug?: string; excerpt?: string; content: string;
  coverUrl?: string | null; categoryId?: string | null; tags?: string; isPublished?: boolean;
  isFeatured?: boolean;
}) {
  if (!isAdmin(user)) throw forbidden();

  const title = data.title?.trim() ?? "";
  const content = data.content?.trim() ?? "";
  if (title.length < 3 || title.length > 180) throw badRequest("عنوان مقاله باید بین ۳ تا ۱۸۰ نویسه باشد");
  if (!content) throw badRequest("متن مقاله نمی‌تواند خالی باشد");

  const current = data.id
    ? await db.article.findUnique({ where: { id: data.id } })
    : null;
  if (data.id && !current) throw notFound("مقاله موردنظر یافت نشد");

  const explicitSlug = typeof data.slug === "string" && data.slug.trim().length > 0;
  const slug = current
    ? (explicitSlug ? normalizeArticleSlug(data.slug!) : current.slug)
    : normalizeArticleSlug(explicitSlug ? data.slug! : title.replace(/\s+/g, "-").slice(0, 60));

  // Published URLs are stable. Slug redirects are not modeled in this schema,
  // so refuse an explicit change rather than silently breaking indexed URLs.
  if (current?.isPublished && slug !== current.slug) {
    throw badRequest("برای حفظ آدرس و رتبه سئوی مقاله منتشرشده، نامک آن قابل تغییر نیست");
  }

  const nextPublished = data.isPublished ?? current?.isPublished ?? true;
  const payload = {
    title,
    slug,
    excerpt: data.excerpt?.trim() || content.slice(0, 150),
    content: data.content,
    ...(data.coverUrl !== undefined ? { coverUrl: data.coverUrl?.trim() || null } : {}),
    ...(data.categoryId !== undefined ? { categoryId: data.categoryId || null } : {}),
    tags: data.tags ?? current?.tags ?? "",
    isPublished: nextPublished,
    // Additive magazine flag — set featuredAt only on first-time featuring
    ...(data.isFeatured !== undefined
      ? { isFeatured: data.isFeatured, featuredAt: data.isFeatured ? (current?.featuredAt ?? new Date()) : null }
      : {}),
    // Preserve the original publication timestamp for edits/unpublishing;
    // assign it only when a draft is first published.
    publishedAt: nextPublished
      ? (current?.publishedAt ?? new Date())
      : (current?.publishedAt ?? null),
  };

  try {
    const saved = current
      ? await db.article.update({ where: { id: current.id }, data: payload })
      : await db.article.create({ data: payload });
    // Sync the m2m tag table from the comma-separated tag string (additive;
    // legacy Article.tags column remains the source of truth in the editor).
    const tagNames = [...new Set((payload.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean))];
    if (tagNames.length || (current && (current.tags ?? "").length)) {
      const tagRows = await Promise.all(
        tagNames.map(async (name) => {
          const existing = await db.articleTag.findFirst({ where: { name } });
          if (existing) return existing;
          return db.articleTag.create({
            data: { name, slug: articleTagSlug(name), isHot: HOT_TAG_NAMES.has(name), sort: 100 },
          });
        }),
      );
      await db.articleTagOnArticle.deleteMany({ where: { articleId: saved.id } });
      if (tagRows.length) {
        await db.articleTagOnArticle.createMany({
          data: tagRows.map((t) => ({ articleId: saved.id, tagId: t.id })),
        });
      }
    }
    await audit({
      actorId: user.id,
      action: current ? "ARTICLE_UPDATE" : "ARTICLE_CREATE",
      entity: "Article",
      entityId: saved.id,
      meta: { slug: saved.slug },
    });
    revalidatePath("/articles");
    revalidatePath(`/article/${saved.slug}`);
    // Category/tag/magazine blocks may change alongside the article
    const savedCategory = await db.article.findUnique({ where: { id: saved.id }, select: { category: { select: { slug: true } }, tagsOnArticles: { include: { tag: { select: { slug: true } } } } } });
    if (savedCategory?.category?.slug) revalidatePath(`/articles/category/${savedCategory.category.slug}`);
    for (const t of savedCategory?.tagsOnArticles ?? []) revalidatePath(`/articles/tag/${t.tag.slug}`);
    return { ok: true, id: saved.id, slug: saved.slug };
  } catch (error) {
    if (isPrismaUniqueConflict(error)) {
      throw new ApiError(409, "این نامک قبلاً برای مقاله دیگری ثبت شده است؛ نامک دیگری انتخاب کنید", "ARTICLE_SLUG_CONFLICT");
    }
    throw error;
  }
}
export async function deleteArticle(user: SafeUser, id: string) {
  if (!isAdmin(user)) throw forbidden();
  const article = await db.article.findUnique({ where: { id }, select: { slug: true } });
  if (!article) throw notFound("مقاله موردنظر یافت نشد");
  await db.article.delete({ where: { id } });
  await audit({ actorId: user.id, action: "ARTICLE_DELETE", entity: "Article", entityId: id });
  revalidatePath("/articles");
  revalidatePath(`/article/${article.slug}`);
  return { ok: true };
}
export async function upsertArticleCategory(user: SafeUser, data: { id?: string; name: string; slug?: string }) {
  if (!isAdmin(user)) throw forbidden();
  const slug = data.slug?.trim() || data.name.trim().replace(/\s+/g, "-");
  if (data.id) {
    await db.articleCategory.update({ where: { id: data.id }, data: { name: data.name, slug } });
  } else {
    const exists = await db.articleCategory.findUnique({ where: { slug } });
    if (exists) throw badRequest("نامک دسته تکراری است");
    await db.articleCategory.create({ data: { name: data.name, slug } });
  }
  return { ok: true };
}

// ───────────────────────── Banners ─────────────────────────

export async function activeBanners(position?: string) {
  return db.banner.findMany({
    where: { isActive: true, ...(position ? { position } : {}) },
    orderBy: { sort: "asc" },
    take: 10,
  });
}

export async function adminBanners(user: SafeUser) {
  if (!isAdmin(user)) throw forbidden();
  return db.banner.findMany({ orderBy: { sort: "asc" } });
}

export async function upsertBanner(user: SafeUser, data: {
  id?: string; title: string; imageUrl: string; link?: string; position?: string; sort?: number; isActive?: boolean;
}) {
  if (!isAdmin(user)) throw forbidden();
  const payload = {
    title: data.title, imageUrl: data.imageUrl, link: data.link || null,
    position: data.position && ["HOME_TOP", "HOME_MID", "HOME_BOTTOM", "SIDEBAR"].includes(data.position) ? data.position : "HOME_MID",
    sort: data.sort ?? 0, isActive: data.isActive ?? true,
  };
  if (data.id) await db.banner.update({ where: { id: data.id }, data: payload });
  else await db.banner.create({ data: payload });
  await audit({ actorId: user.id, action: data.id ? "BANNER_UPDATE" : "BANNER_CREATE", entity: "Banner", meta: { title: data.title } });
  return { ok: true };
}

export async function deleteBanner(user: SafeUser, id: string) {
  if (!isAdmin(user)) throw forbidden();
  await db.banner.delete({ where: { id } });
  return { ok: true };
}

// ───────────────────────── FAQs ─────────────────────────

export async function activeFaqs() {
  return db.faq.findMany({ where: { isActive: true }, orderBy: { sort: "asc" } });
}

export async function adminFaqs(user: SafeUser) {
  if (!isAdmin(user)) throw forbidden();
  return db.faq.findMany({ orderBy: { sort: "asc" } });
}

export async function upsertFaq(user: SafeUser, data: { id?: string; question: string; answer: string; category?: string; sort?: number; isActive?: boolean }) {
  if (!isAdmin(user)) throw forbidden();
  const payload = {
    question: data.question,
    answer: data.answer,
    category: data.category || "GENERAL",
    sort: data.sort ?? 0,
    isActive: data.isActive ?? true,
  };
  if (data.id) await db.faq.update({ where: { id: data.id }, data: payload });
  else await db.faq.create({ data: payload });
  return { ok: true };
}

export async function deleteFaq(user: SafeUser, id: string) {
  if (!isAdmin(user)) throw forbidden();
  await db.faq.delete({ where: { id } });
  return { ok: true };
}

// ───────────────────────── CMS pages (admin) ─────────────────────────

export async function adminCmsPages(user: SafeUser) {
  if (!isAdmin(user)) throw forbidden();
  return db.cmsPage.findMany({ orderBy: { sort: "asc" } });
}

export async function upsertCmsPage(user: SafeUser, data: { id?: string; slug: string; title: string; content: string; category?: string; isPublished?: boolean }) {
  if (!isAdmin(user)) throw forbidden();
  const payload = {
    slug: data.slug.trim(), title: data.title, content: data.content,
    category: data.category && ["GENERAL", "LEGAL", "HELP"].includes(data.category) ? data.category : "GENERAL",
    isPublished: data.isPublished ?? true,
  };
  if (data.id) await db.cmsPage.update({ where: { id: data.id }, data: payload });
  else {
    const exists = await db.cmsPage.findUnique({ where: { slug: payload.slug } });
    if (exists) throw badRequest("نامک صفحه تکراری است");
    await db.cmsPage.create({ data: payload });
  }
  await audit({ actorId: user.id, action: data.id ? "CMS_UPDATE" : "CMS_CREATE", entity: "CmsPage", meta: { slug: payload.slug } });
  return { ok: true };
}

export async function deleteCmsPage(user: SafeUser, id: string) {
  if (!isAdmin(user)) throw forbidden();
  await db.cmsPage.delete({ where: { id } });
  return { ok: true };
}
