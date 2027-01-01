"use client";

/** زیربخش «لاگ فعالیت‌ها» — ردپای کامل عملیات بازاریابی (اسلایس AuditLog). */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faNum, faDateTime } from "@/lib/fa";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/site/misc";
import { ChevronRight, ChevronLeft, ScrollText } from "lucide-react";

type AuditRow = { id: string; actorId: string | null; actorPhone: string | null; action: string; entity: string; entityId: string | null; meta: string | null; createdAt: string };

const ACTION_LABELS: Record<string, string> = {
  "marketing.lead.created": "سرنخ ایجاد شد",
  "marketing.lead.updated": "سرنخ ویرایش شد",
  "marketing.lead.import": "ورود CSV",
  "marketing.lead.export.masked": "خروجی ماسک‌شده",
  "marketing.lead.export.full": "خروجی کامل (حساس)",
  "marketing.consent.granted": "رضایت ثبت شد",
  "marketing.consent.revoked": "رضایت لغو شد",
  "marketing.template.created": "قالب ایجاد شد",
  "marketing.template.updated": "قالب ویرایش شد",
  "marketing.template.enabled": "قالب فعال شد",
  "marketing.template.disabled": "قالب غیرفعال شد",
  "marketing.campaign.created": "کمپین ایجاد شد",
  "marketing.campaign.recipients_resolved": "گیرندگان تعیین شدند",
  "marketing.campaign.queue_built": "صف ساخته شد",
  "marketing.campaign.approved": "کمپین تأیید شد",
  "marketing.campaign.paused": "کمپین متوقف شد",
  "marketing.campaign.resumed": "کمپین ادامه یافت",
  "marketing.campaign.cancelled": "کمپین لغو شد",
  "marketing.queue.processed": "پردازش صف",
  "marketing.opportunity.added": "فرصت ثبت شد",
  "marketing.opportunity.reviewed": "فرصت بررسی شد",
  "marketing.opportunity.rejected": "فرصت رد شد",
  "marketing.opportunity.irrelevant": "فرصت نامرتبط",
  "marketing.opportunity.contacted_with_consent": "تماس با رضایت",
  "marketing.opportunity.promoted": "فرصت به سرنخ متصل شد",
};

export function AuditLogsSection() {
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({
    queryKey: ["marketing-audit", page],
    queryFn: () => api.get<{ items: AuditRow[]; total: number; page: number }>(`/api/admin/marketing?view=audit&page=${page}`),
  });

  if (isLoading) return <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>;
  if (!data || data.items.length === 0) return <EmptyState icon={<ScrollText className="h-6 w-6" />} title="لاگی ثبت نشده" />;

  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      <table className="w-full text-xs">
        <thead><tr className="border-b bg-muted/40 text-muted-foreground">
          <th className="p-3 text-right">عملیات</th><th className="p-3 text-right">موجودیت</th>
          <th className="p-3 text-right">جزئیات</th><th className="p-3 text-right">زمان</th>
        </tr></thead>
        <tbody>
          {data.items.map((a) => (
            <tr key={a.id} className="border-b last:border-0 hover:bg-muted/30">
              <td className="p-3 font-bold">{ACTION_LABELS[a.action] ?? a.action}</td>
              <td className="p-3 text-muted-foreground">{a.entity}{a.entityId ? <span className="block text-[10px]" dir="ltr">{a.entityId.slice(0, 14)}…</span> : null}</td>
              <td className="p-3 text-muted-foreground" dir="ltr">{a.meta ? a.meta.slice(0, 110) : "—"}</td>
              <td className="p-3 text-muted-foreground whitespace-nowrap">{faDateTime(a.createdAt.slice(0, 16).replace("T", " "))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center justify-between p-3 text-xs text-muted-foreground">
        <span>مجموع: {faNum(data.total)}</span>
        <div className="flex gap-1.5">
          <Button aria-label="صفحه قبل" size="sm" variant="outline" disabled={data.page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronRight className="h-4 w-4" /></Button>
          <Button aria-label="صفحه بعد" size="sm" variant="outline" disabled={data.page * 50 >= data.total} onClick={() => setPage((p) => p + 1)}><ChevronLeft className="h-4 w-4" /></Button>
        </div>
      </div>
    </div>
  );
}
