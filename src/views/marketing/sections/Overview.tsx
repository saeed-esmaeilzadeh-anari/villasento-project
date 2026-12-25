"use client";

/** زیربخش «نمای کلی» — همه ارقام واقعی از دیتابیس (بدون آمار جعلی). */

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faNum, faDate } from "@/lib/fa";
import { StatCard, EmptyState } from "@/components/site/misc";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  Users, ShieldCheck, Send, MessageSquareText, TrendingUp, UserCheck, UserX, Ban, Inbox,
} from "lucide-react";
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, PieChart, Pie, Cell, Legend,
} from "recharts";
import type { Overview } from "../types";

const STATUS_COLORS: Record<string, string> = {
  NEW: "#3b82f6", PENDING_REVIEW: "#a855f7", CONSENT_REQUIRED: "#f59e0b",
  QUALIFIED: "#10b981", CONTACT_APPROVED: "#14b8a6", MESSAGE_QUEUED: "#6366f1",
  MESSAGE_SENT: "#22c55e", RESPONDED: "#84cc16", CONVERTED: "#16a34a",
  UNSUBSCRIBED: "#f43f5e", BLOCKED: "#64748b",
};

export function OverviewSection({ isSuper }: { isSuper: boolean }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["marketing-overview"],
    queryFn: () => api.get<Overview>("/api/admin/marketing?view=overview"),
    refetchInterval: 60_000,
  });

  if (isLoading) {
    return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}</div>;
  }
  if (error || !data) {
    return <EmptyState icon={<Inbox className="h-6 w-6" />} title="خطا در دریافت آمار" desc="دوباره تلاش کنید" />;
  }

  const statusPie = Object.entries(data.leads.byStatus).map(([k, v]) => ({ name: data.labels.status[k] ?? k, key: k, value: v }));
  const dailyChart = data.daily.map((d) => ({ ...d, dayLabel: faDate(d.day, { withYear: false }) }));

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="کل سرنخ‌ها" value={data.leads.total} icon={<Users className="h-5 w-5" />} hint="ثبت‌شده در CRM" />
        <StatCard title="رضایت معتبر" value={data.leads.consentGranted} icon={<ShieldCheck className="h-5 w-5" />} tone="primary" hint="مجاز برای کمپین" />
        <StatCard title="لغو اشتراک" value={data.leads.consentRevoked} icon={<UserX className="h-5 w-5" />} tone="warning" hint="خروج از ارسال" />
        <StatCard title="انسداد فعال" value={data.leads.suppressed} icon={<Ban className="h-5 w-5" />} tone="danger" hint="لیست سرکوب سراسری" />
        <StatCard title="کمپین فعال" value={data.campaigns.active} icon={<Send className="h-5 w-5" />} hint={`از ${data.campaigns.total} کمپین`} />
        <StatCard title="پیام در صف" value={data.messages.queued} icon={<Inbox className="h-5 w-5" />} hint="وضعیت داخلی صف" />
        <StatCard title="تحویل تأییدشده ارائه‌دهنده" value={data.messages.providerConfirmedDelivered} icon={<MessageSquareText className="h-5 w-5" />} tone="primary" hint="رویداد واقعی ارائه‌دهنده" />
        <StatCard title="نرخ تبدیل" value={`${faNum(String(data.conversionRate))}٪`} icon={<TrendingUp className="h-5 w-5" />} hint="سرنخ → مالک آگهی‌گذار" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border bg-card p-4">
          <h3 className="mb-3 text-sm font-bold">روند سرنخ‌ها و ارسال پیام (۱۴ روز اخیر)</h3>
          {dailyChart.length === 0 ? (
            <EmptyState title="هنوز داده‌ای ثبت نشده" desc="با ثبت نخستین سرنخ، نمودار فعال می‌شود" />
          ) : (
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dailyChart} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="mkt-leads" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#10b981" stopOpacity={0.05} />
                    </linearGradient>
                    <linearGradient id="mkt-sent" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#6366f1" stopOpacity={0.30} />
                      <stop offset="100%" stopColor="#6366f1" stopOpacity={0.04} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.08} />
                  <XAxis dataKey="dayLabel" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip contentStyle={{ borderRadius: 12, direction: "rtl", fontSize: 12 }} />
                  <Area type="monotone" dataKey="leads" name="سرنخ" stroke="#10b981" fill="url(#mkt-leads)" strokeWidth={2} />
                  <Area type="monotone" dataKey="sent" name="ارسال‌شده" stroke="#6366f1" fill="url(#mkt-sent)" strokeWidth={2} />
                  <Area type="monotone" dataKey="delivered" name="تحویل واقعی" stroke="#22c55e" fillOpacity={0} strokeWidth={1.5} strokeDasharray="4 3" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-2xl border bg-card p-4">
          <h3 className="mb-3 text-sm font-bold">ترکیب وضعیت سرنخ‌ها</h3>
          {statusPie.length === 0 ? (
            <EmptyState title="سرنخی ثبت نشده" />
          ) : (
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={statusPie} dataKey="value" nameKey="name" innerRadius={45} outerRadius={80} paddingAngle={3}>
                    {statusPie.map((entry) => (
                      <Cell key={entry.key} fill={STATUS_COLORS[entry.key] ?? "#94a3b8"} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={{ borderRadius: 12, direction: "rtl", fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 11, direction: "rtl" }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      <div className="rounded-2xl border bg-card p-4">
        <h3 className="mb-3 text-sm font-bold">وضعیت ارائه‌دهندگان پیام‌رسانی</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {data.providers.map((p) => (
            <div key={p.channel} className="rounded-xl border p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold">{p.label}</span>
                <Badge variant={p.configured ? "default" : "secondary"} className={cn(!p.configured && "text-muted-foreground")}>
                  {p.configured ? "آماده" : "تنظیم‌نشده"}
                </Badge>
              </div>
              <div className="mt-1.5 text-[11px] text-muted-foreground">{p.hint}</div>
              <div className="mt-2 text-[10px] text-muted-foreground">
                ارسال واقعی: {isSuper && p.realSendEnabled ? "فعال" : "خاموش (حالت آزمایشی)"}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
          پیام‌های در صف هیچ‌گاه «تحویل‌شده» شمرده نمی‌شوند؛ فقط رویدادهای تأیید ارائه‌دهنده در آمار تحویل لحاظ می‌شود.
        </p>
      </div>
    </div>
  );
}
