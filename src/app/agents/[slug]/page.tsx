import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { serializeJsonLd } from "@/lib/seoJson";
import { SITE_NAME } from "@/lib/seoConstants";
import Link from "next/link";
import { faNum, money, shortMoney } from "@/lib/fa";

type Props = { params: Promise<{ slug: string }> };

/**
 * Public agent profile page (/agents/[slug]) — server-rendered for SEO.
 * All numbers come from real database aggregates; nothing is invented.
 */

const SLUG_RE = /^[a-z0-9-]{3,60}$/;

async function loadAgent(slug: string) {
  if (!SLUG_RE.test(slug)) return null;
  const profile = await db.agentProfile.findUnique({
    where: { slug },
    include: {
      user: {
        select: {
          id: true, fullName: true, phone: true, isHostVerified: true,
          createdAt: true, isBlocked: true,
        },
      },
    },
  });
  if (!profile || !profile.isActive || profile.user.isBlocked) return null;
  return profile;
}

async function agentStats(agentUserId: string) {
  const [published, dealDone, viewsAgg, cityRows] = await Promise.all([
    db.property.count({ where: { agentId: agentUserId, status: "PUBLISHED" } }),
    // "done" = no longer active but went through the lifecycle → honest proxy
    db.property.count({
      where: { agentId: agentUserId, status: { in: ["ARCHIVED", "EXPIRED", "SOLD", "RENTED"] } },
    }),
    db.property.aggregate({
      _sum: { viewCount: true },
      where: { agentId: agentUserId, status: "PUBLISHED" },
    }),
    db.property.findMany({
      where: { agentId: agentUserId, status: "PUBLISHED" },
      select: { city: { select: { name: true } }, region: { select: { name: true } } },
      take: 200,
    }),
  ]);
  const areas = new Map<string, number>();
  for (const p of cityRows) {
    const name = p.region?.name ?? p.city?.name;
    if (name) areas.set(name, (areas.get(name) ?? 0) + 1);
  }
  const topAreas = [...areas.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n]) => n);
  return { published, dealDone, totalViews: viewsAgg._sum.viewCount ?? 0, topAreas };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const agent = await loadAgent(slug);
  if (!agent) {
    return { title: "پروفایل مشاور یافت نشد", robots: { index: false, follow: false } };
  }
  const name = agent.user.fullName ?? "مشاور املاک";
  const title = `${name} | مشاور املاک ${agent.agencyName ?? SITE_NAME}`;
  const description =
    (agent.bio?.trim() || `پروفایل رسمی ${name} در ${SITE_NAME} — آگهی‌های منتشرشده، سابقه فعالیت و راه‌های تماس مستقیم.`)
      .slice(0, 300);
  return {
    title,
    description,
    alternates: { canonical: `/agents/${agent.slug}` },
    robots: { index: true, follow: true },
    openGraph: {
      title,
      description,
      url: `/agents/${agent.slug}`,
      type: "profile",
      images: agent.photoUrl ? [{ url: agent.photoUrl, alt: name }] : ["/og-cover.png"],
    },
  };
}

export default async function AgentProfilePage({ params }: Props) {
  const { slug } = await params;
  const agent = await loadAgent(slug);
  if (!agent) notFound();
  const stats = await agentStats(agent.userId);
  const name = agent.user.fullName ?? "مشاور املاک";

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "RealEstateAgent",
    name,
    description: agent.bio?.trim() || undefined,
    url: `/agents/${agent.slug}`,
    image: agent.photoUrl || undefined,
    telephone: agent.phone2 || agent.user.phone,
    address: { "@type": "PostalAddress", addressCountry: "IR" },
    areaServed: stats.topAreas.length ? stats.topAreas : undefined,
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-8" dir="rtl">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />

      <div className="flex flex-col gap-6 rounded-2xl border bg-card p-6 sm:flex-row sm:items-center">
        {agent.photoUrl ? (
          <img src={agent.photoUrl} alt={name} className="h-24 w-24 rounded-full object-cover border" />
        ) : (
          <div className="flex h-24 w-24 items-center justify-center rounded-full border bg-muted text-3xl">{name.slice(0, 1)}</div>
        )}
        <div className="flex-1">
          <h1 className="text-2xl font-bold">
            {name}
            {agent.user.isHostVerified && (
              <span className="mr-2 inline-flex items-center gap-1 rounded-full bg-emerald-600/10 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                ✓ تأییدشده
              </span>
            )}
          </h1>
          <p className="text-muted-foreground">{agent.agencyName ?? "مشاور املاک ویلاسنتو"}</p>
          {agent.licenseNo && <p className="mt-1 text-sm text-muted-foreground">شماره پروانه: {faNum(agent.licenseNo)}</p>}
          {agent.bio && <p className="mt-3 text-sm leading-7">{agent.bio}</p>}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "آگهی فعال", value: faNum(stats.published) },
          { label: "تکمیل‌شده", value: faNum(stats.dealDone) },
          { label: "بازدید آگهی‌ها", value: faNum(stats.totalViews) },
          { label: "محدوده‌های فعالیت", value: stats.topAreas.length ? faNum(stats.topAreas.length) : "—" },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border bg-card p-4 text-center">
            <div className="text-xl font-bold">{s.value}</div>
            <div className="mt-1 text-xs text-muted-foreground">{s.label}</div>
          </div>
        ))}
      </div>

      {stats.topAreas.length > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">فعال در: {stats.topAreas.join("، ")}</p>
      )}

      <h2 className="mt-10 text-lg font-bold">آگهی‌های منتشرشده</h2>
      <AgentListings agentUserId={agent.userId} />

      <div className="mt-10 rounded-2xl border bg-card p-5">
        <h2 className="text-base font-bold">تماس با مشاور</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          تماس مستقیم: <span dir="ltr" className="font-semibold">{faNum(agent.phone2 ?? agent.user.phone)}</span>
        </p>
        <a href="/#/requests" className="mt-3 inline-flex rounded-lg border px-4 py-2 text-sm font-medium hover:bg-muted">
          ثبت درخواست ملک (بازار معکوس)
        </a>
      </div>
    </div>
  );
}

async function AgentListings({ agentUserId }: { agentUserId: string }) {
  const rows = await db.property.findMany({
    where: { agentId: agentUserId, status: "PUBLISHED" },
    orderBy: [{ isFeatured: "desc" }, { createdAt: "desc" }],
    take: 24,
    select: {
      id: true, slug: true, code: true, title: true, transactionType: true,
      salePrice: true, rahnAmount: true, rentAmount: true, viewCount: true,
      city: { select: { name: true } },
      images: { orderBy: { sort: "asc" }, take: 1, select: { url: true } },
    },
  });
  if (!rows.length) {
    return <p className="mt-3 rounded-xl border bg-card p-6 text-sm text-muted-foreground">در حال حاضر آگهی فعالی ثبت نشده است.</p>;
  }
  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((p) => {
        const href = p.transactionType === "STAY"
          ? `/stay/${encodeURIComponent(p.slug ?? p.id)}`
          : `/property/${encodeURIComponent(p.slug ?? p.id)}`;
        const price = p.transactionType === "SALE"
          ? (p.salePrice != null ? money(p.salePrice) : "توافقی")
          : p.transactionType === "RAHN"
            ? (p.rahnAmount != null ? shortMoney(p.rahnAmount) : "—")
            : (p.rentAmount != null ? shortMoney(p.rentAmount) + " /شب" : "—");
        return (
          <Link key={p.id} href={href} className="group overflow-hidden rounded-xl border bg-card transition hover:shadow">
            {p.images[0]?.url ? (
              <img src={p.images[0].url} alt={p.title} className="h-40 w-full object-cover" loading="lazy" />
            ) : (
              <div className="h-40 w-full bg-muted" />
            )}
            <div className="p-3">
              <div className="line-clamp-1 font-semibold group-hover:underline">{p.title}</div>
              <div className="mt-1 flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{p.city?.name ?? ""}</span>
                <span className="font-semibold">{price}</span>
              </div>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
