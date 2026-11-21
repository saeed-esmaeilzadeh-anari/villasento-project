import type { Metadata } from "next";
import { db } from "@/lib/db";
import { STAY_WHERE } from "@/server/services/stays";
import { StayResultsShell } from "@/views/StayResultsShell";
import { parseStayUrl, type StayQueryState } from "@/lib/stayUrl";
import { breadcrumbJsonLd, serializeJsonLd } from "@/lib/seoJson";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export const revalidate = 300;

export async function generateMetadata(): Promise<Metadata> {
  const count = await db.property.count({ where: STAY_WHERE }).catch(() => 0);
  const title = { absolute: "اقامتگاه‌ها | رزرو آنلاین ویلا و باغ‌ویلا | ویلاسنتو" };
  const description = `همه اقامتگاه‌های قابل رزرو ویلاسنتو؛ ${count} اقامتگاه تأییدشده با قیمت شبانه واقعی، تقویم شمسی، نقشه نشان و رزرو تضمینی.`;
  return {
    title,
    description,
    alternates: { canonical: "/stay" },
    robots: { index: count >= 3, follow: true },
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
  const total = await db.property.count({ where: STAY_WHERE }).catch(() => 0);
  const breadcrumb = breadcrumbJsonLd([
    { name: "خانه", path: "/" },
    { name: "اقامتگاه‌ها", path: "/stay" },
  ]);
  return (
    <>
      <script id="vs-jsonld-stay-index" type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }} />
      <StayResultsShell
        place={{
          name: "همه مقاصد",
          typeLabel: "همه اقامتگاه‌ها",
          description: `همه اقامتگاه‌های قابل رزرو ویلاسنتو در یک نگاه — ${total} اقامتگاه تأییدشده با قیمت واقعی.`,
        }}
        scope={{}}
        initialQuery={initialQuery}
      />
    </>
  );
}
