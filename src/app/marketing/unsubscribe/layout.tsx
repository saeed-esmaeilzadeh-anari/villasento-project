import type { Metadata } from "next";

/**
 * Metadata layer for /marketing/unsubscribe.
 *
 * The unsubscribe page is a client component and cannot export metadata
 * itself; without this layout it inherited the root metadata (index: true +
 * canonical "/"). Tokenised one-click unsubscribe URLs are private per
 * recipient — they must never appear in search results.
 */
export const metadata: Metadata = {
  title: "لغو اشتراک پیام‌های ویلاسنتو",
  robots: { index: false, follow: true },
  alternates: { canonical: "/marketing/unsubscribe" },
};

export default function MarketingUnsubscribeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
