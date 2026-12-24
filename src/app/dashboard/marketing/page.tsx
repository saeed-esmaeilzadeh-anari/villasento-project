import type { Metadata } from "next";
import { MarketingDashboard } from "@/views/marketing/MarketingShell";

/**
 * Direct-load route for /dashboard/marketing (in-app navigation is handled
 * by the SPA mapping in src/app/page.tsx — same dual approach as /host/stays).
 * The client shell enforces the ADMIN/SUPER_ADMIN session check.
 */
export const metadata: Metadata = {
  title: "بازاریابی و جذب سرنخ | ویلاسنتو",
  robots: { index: false, follow: false },
};

export default function DashboardMarketingPage() {
  return <MarketingDashboard />;
}
