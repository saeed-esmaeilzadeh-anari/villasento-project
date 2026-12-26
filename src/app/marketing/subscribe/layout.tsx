import type { Metadata } from "next";

/**
 * Metadata layer for /marketing/subscribe.
 *
 * The subscribe landing is a client component and cannot export metadata
 * itself; without this layout it inherited the root canonical ("/"), which is
 * wrong for a real landing URL. Public opt-in page: indexable, but with its
 * own title and self-referencing canonical.
 */
export const metadata: Metadata = {
  title: "ثبت‌نام مالکان و مشاوران | ویلاسنتو",
  description:
    "فرم ثبت‌نام داوطلبانه مالکان و مشاوران املاک در ویلاسنتو؛ با رضایت صریح شما، اطلاعات تماس برای هماهنگی انتشار آگهی ثبت می‌شود.",
  alternates: { canonical: "/marketing/subscribe" },
  openGraph: { title: "ثبت‌نام مالکان و مشاوران | ویلاسنتو", url: "/marketing/subscribe", type: "website" },
};

export default function MarketingSubscribeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
