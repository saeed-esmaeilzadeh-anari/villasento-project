import type { Metadata } from "next";
import { db } from "@/lib/db";
import { STAY_WHERE } from "@/server/services/stays";
import { StayResultsShell } from "@/views/StayResultsShell";
import { parseStayUrl, type StayQueryState } from "@/lib/stayUrl";
import { breadcrumbJsonLd, serializeJsonLd, siteUrl } from "@/lib/seoJson";
import { MIN_INDEXABLE_LISTINGS } from "@/server/seoIndexability";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export const revalidate = 300;

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const [count, sp] = await Promise.all([
    db.property.count({ where: STAY_WHERE }).catch(() => 0),
    searchParams,
  ]);
  const hasDynamicParams = Object.values(sp).some((value) =>
    Array.isArray(value) ? value.some((item) => item.trim() !== "") : typeof value === "string" && value.trim() !== ""
  );
  const title = { absolute: "اجاره روزانه ویلا و باغ‌ویلا | رزرو آنلاین در مشهد و اطراف | ویلاسنتو" };
  const inventoryLabel = count > 0 ? `${count.toLocaleString("fa-IR")} اقامتگاه قابل رزرو` : "فهرست اقامتگاه‌های قابل رزرو";
  const description = `${inventoryLabel} برای اجاره روزانه ویلا و باغ‌ویلا؛ مقصد، تاریخ ورود و خروج با تقویم شمسی و تعداد مهمانان را انتخاب کنید و قیمت هر شب، ظرفیت و امکانات را بررسی کنید.`;
  return {
    title,
    description,
    alternates: { canonical: "/stay" },
    robots: { index: count >= MIN_INDEXABLE_LISTINGS && !hasDynamicParams, follow: true },
    openGraph: { title, description, url: "/stay", type: "website" },
  };
}

export default async function StayIndexPage({ searchParams }: Props) {
  const sp = await searchParams;
  const spObj = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const val = Array.isArray(v) ? v[0] : v;
    if (val != null && val !== "") spObj.set(k, val);
  }
  const initialQuery: StayQueryState = parseStayUrl(spObj);
  const [total, listings] = await Promise.all([
    db.property.count({ where: STAY_WHERE }).catch(() => 0),
    db.property.findMany({
      where: STAY_WHERE,
      orderBy: { createdAt: "desc" },
      take: 12,
      select: { id: true, slug: true, title: true },
    }).catch(() => []),
  ]);
  const breadcrumb = breadcrumbJsonLd([
    { name: "خانه", path: "/" },
    { name: "اجاره روزانه ویلا", path: "/stay" },
  ]);
  const description = "برای اجاره روزانه ویلا و باغ‌ویلا، مقصد، تاریخ ورود و خروج و تعداد مهمانان را انتخاب کنید. قیمت هر شب، ظرفیت، امکانات و وضعیت دسترس‌پذیری را در آگهی هر اقامتگاه بررسی کنید.";
  const collectionJsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "اجاره روزانه ویلا و باغ‌ویلا | ویلاسنتو",
    description,
    url: siteUrl("/stay"),
    inLanguage: "fa-IR",
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: total,
      itemListElement: listings.map((listing, index) => ({
        "@type": "ListItem",
        position: index + 1,
        item: {
          "@type": "Accommodation",
          name: listing.title,
          url: siteUrl(`/stay/${encodeURIComponent(listing.slug ?? listing.id)}`),
        },
      })),
    },
  };
  return (
    <>
      <script id="vs-jsonld-stay-index" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
      <script id="vs-jsonld-stay-collection" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(collectionJsonLd) }} />
      <StayResultsShell
        place={{
          name: "همه مقاصد",
          typeLabel: "اجاره روزانه ویلا",
          description,
        }}
        scope={{}}
        initialQuery={initialQuery}
      />
    </>
  );
}
