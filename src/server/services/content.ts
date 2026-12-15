import { db } from "@/lib/db";
import { ApiError, badRequest, forbidden, notFound } from "../http";
import { revalidatePath } from "next/cache";
import { audit } from "../audit";
import { isAdmin, type SafeUser } from "./properties";

// ───────────────────────── Articles ─────────────────────────

export async function listArticles(opts: { categoryId?: string; q?: string; page?: number; pageSize?: number }) {
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(24, Math.max(1, opts.pageSize ?? 9));
  const where: Record<string, unknown> = { isPublished: true };
  if (opts.categoryId) where.categoryId = opts.categoryId;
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
      category: a.category, author: a.author?.fullName ?? "تحریریه ویلاسنتو",
      viewCount: a.viewCount, publishedAt: a.publishedAt,
    })),
    total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function articleBySlug(slug: string, opts?: { countView?: boolean }) {
  const a = await db.article.findUnique({
    where: { slug },
    include: { category: { select: { name: true, slug: true } }, author: { select: { fullName: true } } },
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
  return { ...a, authorName: a.author?.fullName ?? "تحریریه ویلاسنتو", related };
}

export async function articleCategories() {
  return db.articleCategory.findMany({
    orderBy: { sort: "asc" },
    include: { _count: { select: { articles: { where: { isPublished: true } } } } },
  });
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
    .replace(/[\\s_]+/g, "-")
    .replace(/[^\\p{L}\\p{N}\\p{M}\\u200c-]/gu, "")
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
    : normalizeArticleSlug(explicitSlug ? data.slug! : title.replace(/\\s+/g, "-").slice(0, 60));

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
    await audit({
      actorId: user.id,
      action: current ? "ARTICLE_UPDATE" : "ARTICLE_CREATE",
      entity: "Article",
      entityId: saved.id,
      meta: { slug: saved.slug },
    });
    revalidatePath("/articles");
    revalidatePath(`/article/${saved.slug}`);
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
