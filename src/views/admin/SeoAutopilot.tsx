"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, AlertTriangle, CheckCircle2, Clock3, ExternalLink, Loader2, Play, Power, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { faDateTime, faNum } from "@/lib/fa";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";

type SeoRun = {
  id: string;
  trigger: string;
  status: string;
  startedAt: string;
  completedAt: string | null;
  discoveredUrlCount: number;
  fetchedPageCount: number;
  findingCount: number;
  errorCount: number;
  summaryJson: string;
  errorMessage: string | null;
};

type SeoFinding = {
  id: string;
  ruleId: string;
  severity: string;
  title: string;
  description: string;
  recommendation: string;
  url: string;
  evidenceJson: string;
  status: string;
  priorityScore: number;
  priorityExplanation: string;
  firstSeenAt: string;
  lastSeenAt: string;
};

type SeoDashboard = {
  enabled: boolean;
  maxUrls: number;
  cronExpression: string;
  cronSecretConfigured: boolean;
  siteOrigin: string;
  latestRun: SeoRun | null;
  recentRuns: SeoRun[];
  findings: SeoFinding[];
  counts: { open: number; dismissed: number };
  dataSources: {
    technicalCrawler: boolean;
    searchConsole: boolean;
    analytics4: boolean;
    pageSpeed: boolean;
  };
};

const severityLabel: Record<string, string> = {
  CRITICAL: "بحرانی",
  HIGH: "زیاد",
  MEDIUM: "متوسط",
  LOW: "کم",
};

const runStatusLabel: Record<string, string> = {
  RUNNING: "در حال اجرا",
  COMPLETED: "تکمیل‌شده",
  FAILED: "ناموفق",
};

function severityClass(value: string) {
  if (value === "CRITICAL" || value === "HIGH") return "border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300";
  if (value === "MEDIUM") return "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300";
  return "border-muted bg-muted/40 text-muted-foreground";
}

function RunState({ status }: { status: string }) {
  if (status === "COMPLETED") return <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" /> تکمیل‌شده</span>;
  if (status === "FAILED") return <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400"><XCircle className="h-3.5 w-3.5" /> ناموفق</span>;
  return <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400"><Clock3 className="h-3.5 w-3.5" /> در حال اجرا</span>;
}

export function SeoAutopilotSection() {
  const qc = useQueryClient();
  const [maxUrls, setMaxUrls] = useState("100");
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin-seo-autopilot"],
    queryFn: () => api.get<SeoDashboard>("/api/admin/seo-autopilot"),
    refetchInterval: (query) => query.state.data?.latestRun?.status === "RUNNING" ? 5000 : false,
  });

  useEffect(() => {
    if (data) setMaxUrls(String(data.maxUrls));
  }, [data?.maxUrls]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-seo-autopilot"] });

  const configure = useMutation({
    mutationFn: (input: { enabled?: boolean; maxUrls?: number }) =>
      api.post("/api/admin/seo-autopilot", { action: "configure", ...input }),
    onSuccess: () => {
      toast.success("تنظیمات دستیار سئو ذخیره شد");
      refresh();
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const run = useMutation({
    mutationFn: () => api.post<{ skipped: boolean; reason?: string; run?: SeoRun; summary?: Record<string, unknown> }>(
      "/api/admin/seo-autopilot",
      { action: "run" },
    ),
    onSuccess: (result) => {
      if (result.skipped) {
        toast.info("یک تحلیل دیگر در حال اجراست یا تحلیل روز جاری قبلاً تکمیل شده است");
      } else {
        toast.success("تحلیل فنی سایت با موفقیت ثبت شد");
      }
      refresh();
    },
    onError: (error) => {
      toast.error((error as Error).message);
      refresh();
    },
  });

  const dismiss = useMutation({
    mutationFn: (id: string) => api.post("/api/admin/seo-autopilot", { action: "dismiss", id }),
    onSuccess: () => {
      toast.success("یافته از فهرست موارد باز خارج شد");
      refresh();
    },
    onError: (error) => toast.error((error as Error).message),
  });

  if (isLoading) return <Skeleton className="h-96 rounded-2xl" />;
  if (isError || !data) {
    return (
      <div className="rounded-2xl border bg-card p-6 text-center space-y-3">
        <AlertTriangle className="mx-auto h-8 w-8 text-amber-500" />
        <p className="font-bold">دریافت وضعیت دستیار سئو ممکن نشد</p>
        <p className="text-xs text-muted-foreground">ساختار دیتابیس جدید را بررسی کنید و در صورت نیاز نسخه Standalone را کامل به‌روزرسانی و سرور را Restart کنید.</p>
        <Button size="sm" variant="outline" onClick={() => refetch()}><RefreshCw className="h-4 w-4 ml-1" /> تلاش مجدد</Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border bg-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-primary/10 p-2.5 text-primary"><Activity className="h-6 w-6" /></div>
            <div>
              <h2 className="font-black text-base">VilaSento AI SEO Autopilot</h2>
              <p className="text-xs text-muted-foreground mt-1">ممیزی فنی، ثبت مشکلات و پیشنهاد اصلاح با شواهد قابل بررسی</p>
            </div>
          </div>
          <span className={"inline-flex w-fit items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold " + (data.enabled ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300" : "border-muted bg-muted text-muted-foreground")}>
            <span className={"h-2 w-2 rounded-full " + (data.enabled ? "bg-emerald-500" : "bg-muted-foreground")} />
            {data.enabled ? "فعال" : "غیرفعال"}
          </span>
        </div>

        <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
          <div className="rounded-xl border p-3">
            <p className="text-[11px] text-muted-foreground">یافته‌های باز</p>
            <p className="mt-1 text-2xl font-black tabular-nums">{faNum(data.counts.open)}</p>
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-[11px] text-muted-foreground">یافته‌های ردشده</p>
            <p className="mt-1 text-2xl font-black tabular-nums">{faNum(data.counts.dismissed)}</p>
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-[11px] text-muted-foreground">صفحات بررسی‌شده در آخرین اجرا</p>
            <p className="mt-1 text-2xl font-black tabular-nums">{faNum(data.latestRun?.fetchedPageCount ?? 0)}</p>
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-[11px] text-muted-foreground">خطاهای دریافت آخرین اجرا</p>
            <p className="mt-1 text-2xl font-black tabular-nums">{faNum(data.latestRun?.errorCount ?? 0)}</p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <Button
            disabled={configure.isPending}
            variant={data.enabled ? "outline" : "default"}
            onClick={() => configure.mutate({ enabled: !data.enabled })}
          >
            {configure.isPending ? <Loader2 className="h-4 w-4 animate-spin ml-1" /> : <Power className="h-4 w-4 ml-1" />}
            {data.enabled ? "غیرفعال‌سازی" : "فعال‌سازی دستیار"}
          </Button>
          <Button disabled={!data.enabled || run.isPending || data.latestRun?.status === "RUNNING"} onClick={() => run.mutate()}>
            {run.isPending ? <Loader2 className="h-4 w-4 animate-spin ml-1" /> : <Play className="h-4 w-4 ml-1" />}
            اجرای تحلیل دستی
          </Button>
          <Button variant="ghost" onClick={() => refetch()}><RefreshCw className="h-4 w-4 ml-1" /> تازه‌سازی</Button>
        </div>
      </section>

      <section className="rounded-2xl border bg-card p-4 sm:p-5 space-y-3">
        <h3 className="font-black text-sm">تنظیمات و زمان‌بندی</h3>
        <div className="grid md:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="seo-max-urls" className="text-xs font-bold">حداکثر URL در هر تحلیل</label>
            <Input id="seo-max-urls" type="number" min={10} max={500} dir="ltr" value={maxUrls} onChange={(e) => setMaxUrls(e.target.value)} />
            <p className="text-[10px] text-muted-foreground">برای سازگاری با منابع هاست، مقدار بین ۱۰ تا ۵۰۰ قابل تنظیم است.</p>
          </div>
          <div className="rounded-xl border p-3 text-xs space-y-2">
            <p><span className="font-bold">Cron پیشنهادی:</span> <code dir="ltr">{data.cronExpression}</code></p>
            <p><span className="font-bold">کلید Cron:</span> {data.cronSecretConfigured ? "در متغیرهای محیطی تنظیم شده" : "تنظیم نشده"}</p>
            <p className="text-muted-foreground">زمان دقیق اجرای بعدی توسط Cron هاست تعیین می‌شود؛ برنامه از خودش زمان‌بند دائمی اجرا نمی‌کند.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={configure.isPending || !/^\d+$/.test(maxUrls) || Number(maxUrls) < 10 || Number(maxUrls) > 500 || Number(maxUrls) === data.maxUrls}
            onClick={() => configure.mutate({ maxUrls: Number(maxUrls) })}
          >
            ذخیره سقف بررسی
          </Button>
          <a className="text-xs text-primary hover:underline inline-flex items-center gap-1" href="https://github.com/saeed-esmaeilzadeh-anari/villasento-project/blob/feat/ai-seo-autopilot/docs/seo-autopilot-deploy.md" target="_blank" rel="noreferrer">
            راهنمای نصب و اجرای Cron <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </section>

      <section className="rounded-2xl border bg-card p-4 sm:p-5 space-y-3">
        <h3 className="font-black text-sm">وضعیت منابع داده</h3>
        <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-2 text-xs">
          <div className="rounded-xl border p-3 flex items-center justify-between gap-2">
            <span>خزش فنی Sitemap و صفحات</span>
            <span className="text-emerald-700 dark:text-emerald-400">فعال</span>
          </div>
          <div className="rounded-xl border p-3 flex items-center justify-between gap-2">
            <span>Google Search Console</span><span className="text-muted-foreground">اتصال نشده</span>
          </div>
          <div className="rounded-xl border p-3 flex items-center justify-between gap-2">
            <span>Google Analytics 4</span><span className="text-muted-foreground">اتصال نشده</span>
          </div>
          <div className="rounded-xl border p-3 flex items-center justify-between gap-2">
            <span>PageSpeed Insights</span><span className="text-muted-foreground">اتصال نشده</span>
          </div>
        </div>
        <p className="text-[10px] text-muted-foreground">اعداد این نسخه از ممیزی فنی سایت به دست می‌آیند؛ تا زمان اتصال رسمی، هیچ داده‌ای به‌عنوان کلیک یا رتبه Google گزارش نمی‌شود.</p>
      </section>

      <section className="rounded-2xl border bg-card overflow-hidden">
        <div className="p-4 border-b">
          <h3 className="font-black text-sm">یافته‌های فنی باز</h3>
          <p className="text-[10px] text-muted-foreground mt-1">امتیاز اولویت داخلی است، نه رتبه یا امتیاز گوگل</p>
        </div>
        {data.findings.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-foreground">در بررسی‌های ثبت‌شده، یافته بازی وجود ندارد.</div>
        ) : (
          <div className="divide-y">
            {data.findings.map((finding) => (
              <article key={finding.id} className="p-4 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={"rounded-full border px-2 py-0.5 text-[10px] font-bold " + severityClass(finding.severity)}>{severityLabel[finding.severity] ?? finding.severity}</span>
                      <span className="text-[10px] text-muted-foreground" dir="ltr">{finding.ruleId}</span>
                    </div>
                    <h4 className="font-bold text-sm mt-2">{finding.title}</h4>
                  </div>
                  <div className="shrink-0 rounded-lg bg-muted px-3 py-2 text-center">
                    <p className="text-[10px] text-muted-foreground">اولویت داخلی</p>
                    <p className="font-black text-lg tabular-nums">{faNum(finding.priorityScore)}/۱۰۰</p>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground leading-6">{finding.description}</p>
                <div className="rounded-xl bg-muted/50 p-3 text-xs leading-6">
                  <span className="font-bold">پیشنهاد اصلاح: </span>{finding.recommendation}
                </div>
                <p className="text-[10px] text-muted-foreground break-all" dir="ltr">{finding.url}</p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] text-muted-foreground">{finding.priorityExplanation}</span>
                  <div className="flex gap-2">
                    <a className="inline-flex items-center gap-1 text-xs text-primary hover:underline" href={finding.url} target="_blank" rel="noreferrer">مشاهده صفحه <ExternalLink className="h-3 w-3" /></a>
                    <Button size="sm" variant="ghost" disabled={dismiss.isPending} onClick={() => dismiss.mutate(finding.id)}>رد این پیشنهاد</Button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-2xl border bg-card overflow-hidden">
        <div className="p-4 border-b"><h3 className="font-black text-sm">تاریخچه اجراها</h3></div>
        {data.recentRuns.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">هنوز تحلیلی اجرا نشده است.</div>
        ) : (
          <div className="divide-y">
            {data.recentRuns.map((runItem) => (
              <div key={runItem.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <p className="font-bold">{runItem.trigger === "CRON" ? "اجرای زمان‌بندی‌شده" : "اجرای دستی"}</p>
                  <p className="text-[10px] text-muted-foreground mt-1">{faDateTime(runItem.startedAt)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[10px]">
                  <span>صفحات: {faNum(runItem.fetchedPageCount)}</span>
                  <span>یافته‌ها: {faNum(runItem.findingCount)}</span>
                  <span>خطاها: {faNum(runItem.errorCount)}</span>
                  <RunState status={runItem.status} />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="rounded-xl border border-amber-300/70 bg-amber-50/60 dark:bg-amber-950/20 p-3 text-[11px] leading-6 text-muted-foreground">
        <ShieldCheck className="inline h-4 w-4 ml-1 text-amber-600" />
        این نسخه فقط بررسی و پیشنهاد ثبت می‌کند. هیچ Canonical، Robots، Sitemap، Redirect، Noindex یا محتوای آگهی را خودکار تغییر نمی‌دهد.
      </div>
    </div>
  );
}
