import type { Metadata } from "next";

type Props = { params: Promise<{ id: string }> };

/**
 * Metadata layer for /property/[id]/share.
 *
 * The share page is a client component ("use client") and cannot export
 * metadata itself; without this layout it inherited the root metadata
 * (index: true + canonical "/"). It is a personal sharing utility — never a
 * search surface — so it is explicitly noindex and self-canonicalised.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  return {
    title: "اشتراک‌گذاری آگهی | ویلاسنتو",
    robots: { index: false, follow: true },
    alternates: { canonical: `/property/${encodeURIComponent(id)}/share` },
  };
}

export default function PropertyShareLayout({ children }: { children: React.ReactNode }) {
  return children;
}
