"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity, AlertTriangle, Bot, CheckCircle2, Compass, ExternalLink, FileText, Globe,
  Image as ImageIcon, KeyRound, Layers, Link2, Loader2, Megaphone, PauseCircle, PlayCircle,
  RefreshCw, Search, Send, ShieldCheck, Sparkles, TrendingUp, XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import { faDateTime, faNum } from "@/lib/fa";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend,
} from "recharts";

// ──────────────────────────── types (mirror of the server payload) ────────────────────────────

type Opportunity = {
  id: string; source: string; query: string; area: string; intent: string;
  impressions: number | null; clicks: number | null; ctr: number | null; position: number | null;
  suggestedLanding: string; rationale: string; aiExplanation: string | null; aiEnhanced: boolean;
  priority: number; priorityExplanation: string; status: string;
};

type Suggestion = {
  id: string; kind: string; targetType: string; targetUrl: string | null; targetLabel: string;
  proposedValue: string; originalValue: string; rationale: string; aiEnhanced: boolean; status: string;
  appliedAt: string | null;
};

type Draft = {
  id: string; kind: string; title: string; summary: string; bodyMarkdown: string;
  regionName: string | null; status: string; aiEnhanced: boolean; publishedArticleId: string | null;
  createdAt: string;
};

type ShareLink = {
  id: string; code: string; channel: string; label: string; utmSource: string;
  utmCampaign: string; clickCount: number; lastClickAt: string | null; createdAt: string;
  propertyId: string | null;
};

type GrowthDashboard = {
  engine: {
    enabled: boolean; syncWindowTehran: string; weeklyReportWindowTehran: string;
    weeklyReportTehranWeekday: number; publishTelegramChatIdMasked: string; publishBaleChatIdMasked: string;
  };
  connection: {
    connected: boolean; status?: string; encryptionReady: boolean; envConfigured: boolean;
    dashboardConfigured: boolean; clientIdMasked: string; scopesGranted: string[];
    siteUrl?: string | null; analyticsPropertyId?: string | null; analyticsPropertyName?: string | null;
    lastSyncAt?: string | null; lastSyncError?: string | null;
  };
  scheduler: {
    registered: boolean; status: string; nextRunAt: string | null; lastAttemptAt: string | null;
    lastSuccessAt: string | null; attemptsToday: number; dailyWindowTehran: string; note: string;
  };
  funnel: {
    series: { day: string; detailViews: number; contactClicks: number; searchUsed: number; formSuccess: number; listingRegisters: number; inquiries: number; visitRequests: number; bookings: number }[];
    totals: Record<string, number>;
  } | null;
  topPages: { title: string; url: string; area: string; viewCount: number }[];
  searchConsole: {
    available: boolean;
    last30Days: { impressions: number; clicks: number; ctr: number; avgPosition: number; days: number } | null;
    daily: { day: string; impressions: number; clicks: number }[];
    topQueries: { query: string; impressions: number; clicks: number; ctr: number; position: number }[];
    topLandingPages: { url: string; impressions: number; clicks: number; ctr: number; position: number }[];
    note: string;
  };
  latestSync: { startedAt: string; stats: Record<string, unknown> } | null;
  weeklyReport: { startedAt: string; payload: { tehranWeek: string; internal: Record<string, number> | null; searchConsole: { available: boolean; reason?: string; impressionsLast7?: number; clicksLast7?: number }; analytics4: { available: boolean; reason?: string; activeUsers7d?: number; sessions7d?: number } } } | null;
  sitemapStatus: { connected: boolean; sitemaps: { path: string; isPending?: boolean; hasErrors: boolean; lastSubmitted?: string }[]; errors: string[] };
  indexing: { recentRuns: { id: string; startedAt: string; status: string; stats: Record<string, unknown> }[] };
  opportunities: { items: Opportunity[]; counts: Record<string, number> };
  suggestions: { items: Suggestion[]; pending: number; applied: number; failed: number };
  drafts: { items: Draft[]; pending: number; published: number };
  shares: { links: ShareLink[]; daily: { day: string; clicks: number }[]; totalClicksInRange: number } | null;
  dataSources: { aiEnhancement: boolean; searchConsole: boolean; analytics4: boolean; crawler: boolean; ga4Script: boolean };
  guidance: { urlInspection: string; honesty: string };
};

const TABS = [
  { key: "overview", label: "نمای کلی", icon: TrendingUp },
  { key: "google", label: "اتصال گوگل", icon: Globe },
  { key: "keywords", label: "فرصت‌های جست‌وجو", icon: Search },
  { key: "seo", label: "دستیار سئو", icon: Sparkles },
  { key: "content", label: "محتوای هوشمند", icon: FileText },
  { key: "campaigns", label: "کمپین و اشتراک‌گذاری", icon: Megaphone },
  { key: "indexing", label: "مدیریت ایندکس", icon: Layers },
  { key: "settings", label: "تنظیمات", icon: KeyRound },
];

const INTENT_LABEL: Record<string, string> = {
  BUY: "خرید", SELL: "فروش", RENT: "اجاره", RAHN: "رهن", STAY: "اقامت", LAND: "زمین", GUIDE: "راهنما",
};

const SUGGESTION_KIND_LABEL: Record<string, string> = {
  META_TITLE: "عنوان متا", META_DESC: "توضیح متا", ALT_TEXT: "متن جایگزین تصویر",
  FAQ: "پرسش متداول", CONTENT_IDEA: "ایدهٔ محتوا", INTERNAL_LINK: "پیوند داخلی",
};

const DRAFT_KIND_LABEL: Record<string, string> = {
  LOCATION_LANDING: "صفحهٔ منطقه‌ای", BUYING_GUIDE: "راهنمای خرید", RENTAL_GUIDE: "راهنمای اجاره",
  MARKET_INFO: "اطلاعات بازار", FAQ_SET: "پرسش‌های متداول",
};

const DRAFT_STATUS_LABEL: Record<string, string> = {
  DRAFT: "پیش‌نویس", APPROVED: "تأییدشده", PUBLISHED: "منتشرشده", REJECTED: "ردشده",
};

const SUGGESTION_STATUS_LABEL: Record<string, string> = {
  PENDING: "در انتظار تصمیم", APPLIED: "اعمال‌شده", REJECTED: "ردشده", DISMISSED: "نادیده", FAILED: "ناموفق",
};

function pct(value: number | null): string {
  if (value == null) return "—";
  return faNum((value * 100).toFixed(1)) + "٪";
}

function num(value: number | null | undefined): string {
  if (value == null) return "—";
  return faNum(Math.round(value).toLocaleString("en-US").replace(/,/g, "٬"));
}

function DataSourceBadge({ available, label }: { available: boolean; label: string }) {
  return available ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-700 text-[10px] px-2 py-0.5">
      <CheckCircle2 className="h-3 w-3" /> {label}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 text-slate-500 text-[10px] px-2 py-0.5">
      <XCircle className="h-3 w-3" /> {label} — در دسترس نیست
    </span>
  );
}

// ──────────────────────────── main section ────────────────────────────

export function GrowthEngineSection() {
  const [tab, setTab] = useState("overview");
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["admin", "growth"],
    queryFn: () => api.get<GrowthDashboard>("/api/admin/growth"),
    refetchInterval: 120_000,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["admin", "growth"] });

  const action = useMutation({
    mutationFn: (input: { action: string; id?: string; data?: Record<string, unknown> }) =>
      api.post<Record<string, unknown>>("/api/admin/growth", { action: input.action, id: input.id, ...(input.data ?? {}) }),
    onSuccess: (_data, variables) => {
      invalidate();
      toast.success("انجام شد");
      void variables;
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (query.isLoading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}
        </div>
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    );
  }
  if (query.isError || !query.data) {
    return (
      <div className="rounded-2xl border bg-card p-6 text-sm text-muted-foreground flex items-center gap-2">
        <AlertTriangle className="h-5 w-5 text-amber-500" />
        بارگذاری داشبورد رشد ناموفق بود؛ دوباره تلاش کنید.
      </div>
    );
  }

  const d = query.data;

  return (
    <div className="space-y-5">
      {/* header */}
      <div className="rounded-2xl border bg-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-black text-base flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-primary" />
            رشد هوشمند ویلاسنتو
          </h2>
          <p className="text-[11px] text-muted-foreground mt-1 max-w-2xl leading-5">
            {d.guidance.honesty}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DataSourceBadge available={d.dataSources.searchConsole} label="Search Console" />
          <DataSourceBadge available={d.dataSources.analytics4} label="GA4" />
          <DataSourceBadge available={d.dataSources.aiEnhancement} label="هوش مصنوعی" />
          <Button size="sm" variant="outline" onClick={() => query.refetch()} disabled={query.isFetching}>
            <RefreshCw className={"h-4 w-4" + (query.isFetching ? " animate-spin" : "")} /> تازه‌سازی
          </Button>
        </div>
      </div>

      {/* tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={"shrink-0 rounded-xl border px-3 py-2 text-xs font-bold flex items-center gap-1.5 transition-colors " +
              (tab === t.key ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted")}
          >
            <t.icon className="h-3.5 w-3.5" /> {t.label}
          </button>
        ))}
      </div>

      {tab === "overview" && <OverviewTab d={d} action={action} />}
      {tab === "google" && <GoogleTab d={d} action={action} />}
      {tab === "keywords" && <KeywordsTab d={d} action={action} />}
      {tab === "seo" && <SeoTab d={d} action={action} />}
      {tab === "content" && <ContentTab d={d} action={action} />}
      {tab === "campaigns" && <CampaignsTab d={d} action={action} />}
      {tab === "indexing" && <IndexingTab d={d} action={action} />}
      {tab === "settings" && <SettingsTab d={d} action={action} />}
    </div>
  );
}

type ActionMutation = ReturnType<typeof useMutation<{ onSuccess?: unknown }, Error, { action: string; id?: string; data?: Record<string, unknown> }>>;

// ──────────────────────────── overview ────────────────────────────

function OverviewTab({ d, action }: { d: GrowthDashboard; action: ActionMutation }) {
  const funnel = d.funnel;
  const funnelSeries = (funnel?.series ?? []).map((s) => ({ ...s, day: s.day.slice(5) }));
  const gscSeries = d.searchConsole.daily.map((row) => ({ day: row.day.slice(5), impressions: row.impressions, clicks: row.clicks }));

  return (
    <div className="space-y-5">
      {/* KPI cards — real database rows */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi title="بازدید جزئیات آگهی" value={num(funnel?.totals.detailViews)} hint="دادهٔ واقعی دیتابیس (۳۰ روز اخیر)" />
        <Kpi title="کلیک تماس / تلفن" value={num(funnel?.totals.contactClicks)} hint="رویداد واقعی CONTACT" />
        <Kpi title="استفاده از جست‌وجو" value={num(funnel?.totals.searchUsed)} hint="شمارش تجمیعی روزانه، بدون اطلاعات شخصی" />
        <Kpi title="ثبت‌نام موفق فرم‌ها" value={num(funnel?.totals.formSuccess)} hint="رویداد تجمیعی واقعی" />
        <Kpi title="ثبت آگهی جدید" value={num(funnel?.totals.listingRegisters)} hint="شمارش واقعی جدول آگهی‌ها" />
        <Kpi title="درخواست خرید/اجاره" value={num(funnel?.totals.inquiries)} hint="بازار معکوس — ردیف‌های واقعی" />
        <Kpi title="درخواست بازدید" value={num(funnel?.totals.visitRequests)} hint="ردیف‌های واقعی" />
        <Kpi title="رزرو اقامتگاه" value={num(funnel?.totals.bookings)} hint="رزروهای واقعی" />
      </div>

      {/* organic search — Search Console (honest) */}
      <div className="rounded-2xl border bg-card p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-black text-sm flex items-center gap-2">
            <Search className="h-4 w-4 text-primary" /> ترافیک جست‌وجوی گوگل (Search Console)
          </h3>
          <DataSourceBadge available={d.searchConsole.available} label="دادهٔ Search Console" />
        </div>
        {d.searchConsole.available && d.searchConsole.last30Days ? (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
              <Kpi title="نمایش در گوگل" value={num(d.searchConsole.last30Days.impressions)} hint="۳۰ روز اخیر — دادهٔ واقعی API" />
              <Kpi title="کلیک از گوگل" value={num(d.searchConsole.last30Days.clicks)} hint="دادهٔ واقعی API" />
              <Kpi title="نرخ کلیک (CTR)" value={pct(d.searchConsole.last30Days.ctr)} hint="محاسبه‌شده از خود داده‌های گوگل" />
              <Kpi title="میانگین جایگاه" value={num(d.searchConsole.last30Days.avgPosition)} hint="میانگین وزنی بر اساس نمایش واقعی" />
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={gscSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="day" tick={{ fontSize: 10 }} reversed />
                  <YAxis tick={{ fontSize: 10 }} orientation="right" />
                  <Tooltip />
                  <Legend />
                  <Area type="monotone" dataKey="impressions" name="نمایش" stroke="#0ea5e9" fill="#e0f2fe" strokeWidth={2} />
                  <Area type="monotone" dataKey="clicks" name="کلیک" stroke="#14b8a6" fill="#ccfbf1" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </>
        ) : (
          <div className="text-xs text-muted-foreground bg-muted rounded-xl p-4 leading-6">
            {d.searchConsole.note}
            <div className="mt-2">
              <Button size="sm" variant="outline" onClick={() => action.mutate({ action: "sync-now" })} disabled={action.isPending}>
                <RefreshCw className="h-4 w-4" /> همگام‌سازی اکنون
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* internal funnel chart */}
      {funnel && (
        <div className="rounded-2xl border bg-card p-4">
          <h3 className="font-black text-sm mb-3 flex items-center gap-2">
            <Activity className="h-4 w-4 text-primary" /> روند روزانهٔ مخاطب واقعی (دیتابیس)
          </h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={funnelSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="day" tick={{ fontSize: 10 }} reversed />
                <YAxis tick={{ fontSize: 10 }} orientation="right" allowDecimals={false} />
                <Tooltip />
                <Legend />
                <Area type="monotone" dataKey="detailViews" name="بازدید آگهی" stroke="#6366f1" fill="#e0e7ff" strokeWidth={2} />
                <Area type="monotone" dataKey="contactClicks" name="کلیک تماس" stroke="#f59e0b" fill="#fef3c7" strokeWidth={2} />
                <Area type="monotone" dataKey="searchUsed" name="جست‌وجو" stroke="#10b981" fill="#d1fae5" strokeWidth={2} />
                <Area type="monotone" dataKey="inquiries" name="درخواست ملک" stroke="#ef4444" fill="#fee2e2" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* weekly report + scheduler */}
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border bg-card p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-black text-sm flex items-center gap-2">
              <FileText className="h-4 w-4 text-primary" /> گزارش هفتگی
            </h3>
            <Button size="sm" variant="outline" onClick={() => action.mutate({ action: "report.weekly" })} disabled={action.isPending}>
              ساخت گزارش اکنون
            </Button>
          </div>
          {d.weeklyReport ? (
            <div className="text-xs space-y-1.5 text-muted-foreground">
              <div>هفتهٔ {faNum(d.weeklyReport.payload.tehranWeek)} — {faDateTime(d.weeklyReport.startedAt)}</div>
              {d.weeklyReport.payload.internal && (
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <span>بازدید آگهی: <b>{num(d.weeklyReport.payload.internal.detailViews)}</b></span>
                  <span>کلیک تماس: <b>{num(d.weeklyReport.payload.internal.contactClicks)}</b></span>
                  <span>ثبت آگهی: <b>{num(d.weeklyReport.payload.internal.listingRegisters)}</b></span>
                </div>
              )}
              <div>
                Search Console: {d.weeklyReport.payload.searchConsole.available
                  ? `نمایش ۷ روز اخیر ${num(d.weeklyReport.payload.searchConsole.impressionsLast7)} / کلیک ${num(d.weeklyReport.payload.searchConsole.clicksLast7)}`
                  : (d.weeklyReport.payload.searchConsole.reason ?? "در دسترس نیست")}
              </div>
              <div>
                GA4: {d.weeklyReport.payload.analytics4.available
                  ? `کاربر فعال ${num(d.weeklyReport.payload.analytics4.activeUsers7d)} / نشست ${num(d.weeklyReport.payload.analytics4.sessions7d)}`
                  : (d.weeklyReport.payload.analytics4.reason ?? "در دسترس نیست")}
              </div>
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">هنوز گزارشی ساخته نشده است؛ هر پنجشنبه صبح به‌طور خودکار ساخته می‌شود.</div>
          )}
        </div>

        <div className="rounded-2xl border bg-card p-4 space-y-2">
          <h3 className="font-black text-sm flex items-center gap-2">
            <Bot className="h-4 w-4 text-primary" /> وضعیت زمان‌بند خودکار
          </h3>
          <div className="text-xs text-muted-foreground space-y-1">
            <div className="flex items-center gap-2">
              {d.scheduler.registered
                ? <span className="rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 text-[10px]">فعال در این سرور</span>
                : <span className="rounded-full bg-slate-100 text-slate-500 px-2 py-0.5 text-[10px]">غیرفعال (محیط توسعه یا بازسازی)</span>}
              <span>وضعیت: {d.scheduler.status}</span>
            </div>
            <div>پنجرهٔ روزانه: {faNum(d.scheduler.dailyWindowTehran)} به وقت تهران (قابل تنظیم در تب تنظیمات)</div>
            <div>آخرین اجرای موفق: {d.scheduler.lastSuccessAt ? faDateTime(d.scheduler.lastSuccessAt) : "—"}</div>
            <div>تلاش‌های امروز: {faNum(d.scheduler.attemptsToday)}</div>
            <div className="leading-5">{d.scheduler.note}</div>
          </div>
        </div>
      </div>

      {/* top internal landing pages */}
      {d.topPages.length > 0 && (
        <div className="rounded-2xl border bg-card p-4">
          <h3 className="font-black text-sm mb-3">پربازدیدترین صفحات فرودی واقعی</h3>
          <div className="grid md:grid-cols-2 gap-2">
            {d.topPages.map((p) => (
              <a key={p.url} href={p.url} target="_blank" rel="noreferrer"
                className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs hover:bg-muted">
                <span className="truncate flex items-center gap-1.5">
                  <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" /> {p.title}
                  {p.area && <span className="text-muted-foreground">({p.area})</span>}
                </span>
                <b className="tabular-nums shrink-0">{num(p.viewCount)}</b>
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Kpi({ title, value, hint }: { title: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border bg-card p-4">
      <div className="text-[11px] text-muted-foreground">{title}</div>
      <div className="text-xl font-black mt-1 tabular-nums">{value}</div>
      {hint && <div className="text-[10px] text-muted-foreground mt-1">{hint}</div>}
    </div>
  );
}
