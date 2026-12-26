"use client";

/** زیربخش «گزارش ارسال» — تفکیک وضعیت داخلی صف از تحویل واقعی ارائه‌دهنده. */

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faNum } from "@/lib/fa";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, StatCard } from "@/components/site/misc";
import { BarChart3, CheckCircle2, XCircle, Inbox, Ban } from "lucide-react";
import type { CampaignReport } from "../types";

type ReportsList = Awaited<ReturnType<typeof fetchReports>>;

async function fetchReports() {
  const campaigns = await api.get<{ campaigns: Array<{ id: string; name: string; status: string; sentCount: number; failedCount: number; queuedCount: number }> }>("/api/admin/marketing?view=campaigns");
  return campaigns.campaigns;
}

export function DeliverySection() {
  const { data, isLoading } = useQuery({
    queryKey: ["marketing-delivery-list"],
    queryFn: fetchReports,
    refetchInterval: 30_000,
  });

  const overview = useQuery({
    queryKey: ["marketing-overview"],
    queryFn: () => api.get<{ messages: { queued: number; skipped: number; providerConfirmedDelivered: number; replied: number } }>("/api/admin/marketing?view=overview"),
    refetchInterval: 30_000,
  });

  if (isLoading) return <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>;
  if (!data || data.length === 0) return <EmptyState icon={<BarChart3 className="h-6 w-6" />} title="کمپینی برای گزارش وجود ندارد" />;

  const totals = data.reduce((acc, c) => ({
    queued: acc.queued + c.queuedCount, sent: acc.sent + c.sentCount, failed: acc.failed + c.failedCount,
  }), { queued: 0, sent: 0, failed: 0 });

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="در صف (زنده)" value={overview.data?.messages.queued ?? 0} icon={<Inbox className="h-5 w-5" />} hint="همین الان در انتظار پردازش" />
        <StatCard title="ارسال داخلی موفق" value={totals.sent} icon={<CheckCircle2 className="h-5 w-5" />} tone="primary" hint="مجموع ارسال‌های کمپین‌ها (شامل DEMO)" />
        <StatCard title="ناموفق" value={totals.failed} icon={<XCircle className="h-5 w-5" />} tone="danger" hint="پس از همه تلاش‌ها" />
        <StatCard title="مستثنا (SKIPPED)" value={overview.data?.messages.skipped ?? 0} icon={<Ban className="h-5 w-5" />} tone="warning" hint="بدون رضایت / انسداد / کانال تنظیم‌نشده" />
      </div>

      <ul className="space-y-3">
        {data.map((c) => (
          <li key={c.id} className="rounded-2xl border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-bold">{c.name}</div>
              <Badge variant="outline">{c.status}</Badge>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-xl bg-muted/50 p-2"><div className="font-black">{faNum(c.queuedCount)}</div><div className="text-[10px] text-muted-foreground">صف</div></div>
              <div className="rounded-xl bg-emerald-50 p-2 dark:bg-emerald-950/30"><div className="font-black text-emerald-600">{faNum(c.sentCount)}</div><div className="text-[10px] text-muted-foreground">ارسال</div></div>
              <div className="rounded-xl bg-rose-50 p-2 dark:bg-rose-950/30"><div className="font-black text-rose-600">{faNum(c.failedCount)}</div><div className="text-[10px] text-muted-foreground">ناموفق</div></div>
            </div>
          </li>
        ))}
      </ul>

      <p className="text-[11px] leading-5 text-muted-foreground">
        گزارش هر کمپین (شامل شناسه پیام ارائه‌دهنده و وضعیت رویداد واقعی) از بخش «کمپین‌ها → گزارش» قابل مشاهده است. رویداد تحویل فقط از ارائه‌دهنده ثبت می‌شود و «ارسال داخلی» با «تحویل تأییدشده» یکی نیست.
      </p>
    </div>
  );
}
