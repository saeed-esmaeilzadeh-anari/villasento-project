"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity, AlertTriangle, Bot, CheckCircle2, Clock3, Cpu, ExternalLink, Globe,
  Layers, Loader2, PauseCircle, Play, PlayCircle, Power, RefreshCw, RotateCcw,
  ShieldCheck, Sparkles, Timer, Wrench, XCircle,
} from "lucide-react";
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

type SeoFix = {
  id: string;
  ruleId: string;
  url: string;
  kind: string;
  status: string;
  targetType: string;
  title: string;
  proposedValue: string;
  originalValue: string;
  explanation: string;
  aiEnhanced: boolean;
  createdAt: string;
  appliedAt: string | null;
  verifiedAt: string | null;
  rolledBackAt: string | null;
};

type SeoDashboard = {
  enabled: boolean;
  autoFix: boolean;
  maxUrls: number;
  cronExpression: string;
  cronSecretConfigured: boolean;
  siteOrigin: string;
  latestRun: SeoRun | null;
  recentRuns: SeoRun[];
  findings: SeoFinding[];
  counts: { open: number; dismissed: number; fixed: number };
  health: { score: number; label: string; explanation: string; bySeverity: Record<string, number> };
  scheduler: {
    registered: boolean;
    status: string;
    nextRunAt: string | null;
    lastAttemptAt: string | null;
    lastSuccessAt: string | null;
    dayKey: string | null;
    attemptsToday: number;
    tickIntervalSeconds: number;
    dailyWindowTehran: string;
    note: string;
  };
  coverage: { total: number; checked: number; remaining: number; lastCheckedAt: string | null };
  fixes: {
    pendingReview: number;
    autoSafePending: number;
    verified: number;
    failed: number;
    rolledBack: number;
    recent: SeoFix[];
  };
  dataSources: {
    technicalCrawler: boolean;
    searchConsole: boolean;
    analytics4: boolean;
    pageSpeed: boolean;
    aiEnhancement: boolean;
  };
};

const severityLabel: Record<string, string> = {
  CRITICAL: "بحرانی",
  HIGH: "زیاد",
  MEDIUM: "متوسط",
  LOW: "کم",
};

const fixKindLabel: Record<string, string> = {
  AUTO_SAFE: "اصلاح خودکار امن",
  NEEDS_REVIEW: "نیازمند بررسی مدیر",
  FORBIDDEN: "تغییر ممنوعه",
};

const fixStatusLabel: Record<string, string> = {
  PROPOSED: "پیشنهاد جدید",
  APPLIED: "اعمال‌شده",
  VERIFIED: "اعمال و تأییدشده",
  FAILED: "ناموفق",
  ROLLED_BACK: "بازگردانی‌شده",
  REJECTED: "ردشده",
  DISMISSED: "بسته‌شده",
};

const runTriggerLabel: Record<string, string> = {
  MANUAL: "اجرای دستی",
  CRON: "اجرای Cron (اختیاری)",
  SCHEDULED: "اجرای خودکار زمان‌بند",
};

function severityClass(value: string) {
  if (value === "CRITICAL" || value === "HIGH") return "border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300";
  if (value === "MEDIUM") return "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300";
  return "border-muted bg-muted/40 text-muted-foreground";
}

function SchedulerChip({ status, registered }: { status: string; registered: boolean }) {
  if (status === "RUNNING") {
    return (
      <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-sky-300 bg-sky-50 px-3 py-1 text-xs font-bold text-sky-700 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-300">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> در حال اجرای تحلیل
      </span>
    );
  }
  if (status === "PAUSED") {
    return (
      <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
        <PauseCircle className="h-3.5 w-3.5" /> موقتاً متوقف (توسط مدیر)
      </span>
    );
  }
  if (status === "FAILED") {
    return (
      <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-red-300 bg-red-50 px-3 py-1 text-xs font-bold text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
        <AlertTriangle className="h-3.5 w-3.5" /> اجرای روز با خطا مواجه شد
      </span>
    );
  }
  return (
    <span className={"inline-flex w-fit items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold " + (registered ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300" : "border-muted bg-muted text-muted-foreground")}>
      <Timer className="h-3.5 w-3.5" /> {registered ? "فعال — در انتظار پنجرهٔ روزانه" : "منتظر راه‌اندازی برنامه"}
    </span>
  );
}

export function SeoAutopilotSection() {
  const qc = useQueryClient();
  const [maxUrls, setMaxUrls] = useState("100");
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin-seo-autopilot"],
    queryFn: () => api.get<SeoDashboard>("/api/admin/seo-autopilot"),
    refetchInterval: (query) => query.state.data?.latestRun?.status === "RUNNING" ? 5000 : 60000,
  });

  useEffect(() => {
    if (data) setMaxUrls(String(data.maxUrls));
  }, [data?.maxUrls]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-seo-autopilot"] });

  const configure = useMutation({
    mutationFn: (input: { enabled?: boolean; maxUrls?: number; autoFix?: boolean }) =>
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

  const fixAction = useMutation({
    mutationFn: (input: { action: "fix.apply" | "fix.reject" | "fix.rollback"; id: string }) =>
      api.post("/api/admin/seo-autopilot", input),
    onSuccess: (result: unknown, variables) => {
      const summary = result as { verified?: number; rolledBack?: number } | undefined;
      if (variables.action === "fix.apply") {
        if (summary?.verified) toast.success("اصلاح اعمال و در صفحه تأیید شد");
        else if (summary?.rolledBack) toast.warning("اصلاح اعمال اما به‌دلیل عدم تأیید صفحه بازگردانی شد");
        else toast.success("عملیات اصلاح انجام شد");
      } else if (variables.action === "fix.reject") {
        toast.success("پیشنهاد رد شد و دوباره ساخته نمی‌شود");
      } else {
        toast.success("تغییر به مقدار قبلی بازگردانده شد");
      }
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

  const coveragePercent = data.coverage.total > 0
    ? Math.round((data.coverage.checked / data.coverage.total) * 100)
    : 0;

  const summaryOf = (runItem: SeoRun | null) => {
    try {
      return runItem?.summaryJson ? JSON.parse(runItem.summaryJson) as Record<string, unknown> : null;
    } catch {
      return null;
    }
  };
  const lastSummary = summaryOf(data.latestRun);
  const lastFixes = (lastSummary?.fixes ?? null) as { autoApplied?: number; verified?: number; proposed?: number } | null;

  return (
    <div className="space-y-4">
      {/* ── Header ─────────────────────────────────────── */}
      <section className="rounded-2xl border bg-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-primary/10 p-2.5 text-primary"><Activity className="h-6 w-6" /></div>
            <div>
              <h2 className="font-black text-base">VilaSento AI SEO Autopilot</h2>
              <p className="text-xs text-muted-foreground mt-1">ممیزی خودکار، پوشش کامل صفحات، اصلاح امن و ثبت سابقه — بدون Cron و بدون کلید محرمانه</p>
            </div>
          </div>
          <SchedulerChip status={data.scheduler.status} registered={data.scheduler.registered} />
        </div>

        <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
          <div className="rounded-xl border p-3">
            <p className="text-[11px] text-muted-foreground">سلامت فنی داخلی</p>
            <p className="mt-1 text-2xl font-black tabular-nums">{faNum(data.health.score)}<span className="text-xs font-normal text-muted-foreground">/۱۰۰</span></p>
            <p className="text-[10px] text-muted-foreground mt-1">{data.health.label}</p>
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-[11px] text-muted-foreground">یافته‌های باز</p>
            <p className="mt-1 text-2xl font-black tabular-nums">{faNum(data.counts.open)}</p>
            <p className="text-[10px] text-muted-foreground mt-1">بحرانی: {faNum(data.health.bySeverity.CRITICAL ?? 0)} · زیاد: {faNum(data.health.bySeverity.HIGH ?? 0)}</p>
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-[11px] text-muted-foreground">مشکلات رفع‌شده</p>
            <p className="mt-1 text-2xl font-black tabular-nums text-emerald-600 dark:text-emerald-400">{faNum(data.counts.fixed)}</p>
            <p className="text-[10px] text-muted-foreground mt-1">تأییدشده با بررسی مجدد صفحه</p>
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-[11px] text-muted-foreground">اصلاحات خودکار تأییدشده</p>
            <p className="mt-1 text-2xl font-black tabular-nums">{faNum(data.fixes.verified)}</p>
            <p className="text-[10px] text-muted-foreground mt-1">ناموفق/بازگردانی: {faNum(data.fixes.failed + data.fixes.rolledBack)}</p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <Button
            disabled={configure.isPending}
            variant={data.enabled ? "outline" : "default"}
            onClick={() => configure.mutate({ enabled: !data.enabled })}
          >
            {configure.isPending ? <Loader2 className="h-4 w-4 animate-spin ml-1" /> : <Power className="h-4 w-4 ml-1" />}
            {data.enabled ? "توقف موقت دستیار" : "فعال‌سازی دستیار"}
          </Button>
          <Button disabled={run.isPending || data.latestRun?.status === "RUNNING"} onClick={() => run.mutate()}>
            {run.isPending ? <Loader2 className="h-4 w-4 animate-spin ml-1" /> : <Play className="h-4 w-4 ml-1" />}
            اجرای دستی (عیب‌یابی)
          </Button>
          <Button variant="ghost" onClick={() => refetch()}><RefreshCw className="h-4 w-4 ml-1" /> تازه‌سازی</Button>
        </div>
      </section>

      {/* ── Scheduler ─────────────────────────────── */}
      <section className="rounded-2xl border bg-card p-4 sm:p-5 space-y-3">
        <h3 className="font-black text-sm flex items-center gap-2"><Timer className="h-4 w-4" /> وضعیت زمان‌بند داخلی</h3>
        <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-2 text-xs">
          <div className="rounded-xl border p-3 space-y-1">
            <p className="text-[10px] text-muted-foreground">پنجرهٔ روزانه</p>
            <p className="font-bold">ساعت {data.scheduler.dailyWindowTehran} به وقت تهران</p>
            <p className="text-[10px] text-muted-foreground">بررسی هر {faNum(data.scheduler.tickIntervalSeconds)} ثانیه</p>
          </div>
          <div className="rounded-xl border p-3 space-y-1">
            <p className="text-[10px] text-muted-foreground">اجرای بعدی</p>
            <p className="font-bold">{data.scheduler.nextRunAt ? faDateTime(data.scheduler.nextRunAt) : "—"}</p>
          </div>
          <div className="rounded-xl border p-3 space-y-1">
            <p className="text-[10px] text-muted-foreground">آخرین موفقیت</p>
            <p className="font-bold">{data.scheduler.lastSuccessAt ? faDateTime(data.scheduler.lastSuccessAt) : "هنوز اجرا نشده"}</p>
          </div>
          <div className="rounded-xl border p-3 space-y-1">
            <p className="text-[10px] text-muted-foreground">تلاش‌های امروز</p>
            <p className="font-bold">{faNum(data.scheduler.attemptsToday)}</p>
            <p className="text-[10px] text-muted-foreground">حداکثر ۳ تلاش در روز با فاصلهٔ ۳۰ دقیقه</p>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground leading-6">
          <ShieldCheck className="inline h-4 w-4 ml-1 text-emerald-600" />
          {data.scheduler.note} نخستین تحلیل هم بدون هیچ اقدام مدیریتی به‌صورت خودکار اجرا می‌شود و پس از هر Restart، زمان‌بندی از دیتابیس ادامه می‌یابد.
        </p>
      </section>

      {/* ── Coverage ─────────────────────────────── */}
      <section className="rounded-2xl border bg-card p-4 sm:p-5 space-y-3">
        <h3 className="font-black text-sm flex items-center gap-2"><Layers className="h-4 w-4" /> پوشش خزش صفحات</h3>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="rounded-xl border p-3">
            <p className="text-[10px] text-muted-foreground">صفحات کشف‌شده</p>
            <p className="mt-1 text-xl font-black tabular-nums">{faNum(data.coverage.total)}</p>
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-[10px] text-muted-foreground">بررسی‌شده تا امروز</p>
            <p className="mt-1 text-xl font-black tabular-nums">{faNum(data.coverage.checked)}</p>
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-[10px] text-muted-foreground">مانده برای روزهای بعد</p>
            <p className="mt-1 text-xl font-black tabular-nums">{faNum(data.coverage.remaining)}</p>
          </div>
        </div>
        <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
          <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: coveragePercent + "%" }} />
        </div>
        <p className="text-[10px] text-muted-foreground leading-6">
          هر اجرا فقط یک دستهٔ محدود URL را بررسی می‌کند؛ صفحات مهم (صفحهٔ اصلی، صفحات منطقه‌ای و آگهی‌ها) در اولویت هستند و صفحاتی که هرگز بررسی نشده‌اند زودتر انتخاب می‌شوند تا به‌مرور کل سایت پوشش داده شود.
          {lastSummary?.batchSize ? ` در آخرین اجرا ${faNum(Number(lastSummary.batchSize))} صفحه بررسی شد.` : ""}
        </p>
      </section>

      {/* ── Settings + optional fallback ───────────── */}
      <section className="rounded-2xl border bg-card p-4 sm:p-5 space-y-3">
        <h3 className="font-black text-sm">تنظیمات</h3>
        <div className="grid md:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="seo-max-urls" className="text-xs font-bold">حداکثر URL در هر تحلیل</label>
            <Input id="seo-max-urls" type="number" min={10} max={500} dir="ltr" value={maxUrls} onChange={(e) => setMaxUrls(e.target.value)} />
            <p className="text-[10px] text-muted-foreground">برای سازگاری با منابع هاست، مقدار بین ۱۰ تا ۵۰۰ قابل تنظیم است.</p>
          </div>
          <div className="rounded-xl border p-3 text-xs space-y-2">
            <p><span className="font-bold">اصلاح خودکار امن:</span> {data.autoFix ? "فعال" : "غیرفعال"}</p>
            <Button
              size="sm"
              variant="outline"
              disabled={configure.isPending}
              onClick={() => configure.mutate({ autoFix: !data.autoFix })}
            >
              <Wrench className="h-3.5 w-3.5 ml-1" />
              {data.autoFix ? "غیرفعال‌سازی اصلاح خودکار" : "فعال‌سازی اصلاح خودکار"}
            </Button>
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
            راهنمای استقرار <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <p className="text-[10px] text-muted-foreground leading-6">
          مسیر <code dir="ltr">POST /api/internal/seo-autopilot/run</code> فقط به‌عنوان راه جایگزین اختیاری باقی مانده و برای عملکرد روزانه نیازی به آن، به Cron هاست یا کلید <code dir="ltr">SEO_AUTOPILOT_CRON_SECRET</code> نیست.
        </p>
      </section>

      {/* ── Data sources ───────────────────────────── */}
      <section className="rounded-2xl border bg-card p-4 sm:p-5 space-y-3">
        <h3 className="font-black text-sm">وضعیت منابع داده</h3>
        <div className="grid sm:grid-cols-2 xl:grid-cols-5 gap-2 text-xs">
          <div className="rounded-xl border p-3 flex items-center justify-between gap-2">
            <span>خزش فنی Sitemap و صفحات</span>
            <span className="text-emerald-700 dark:text-emerald-400">فعال</span>
          </div>
          <div className="rounded-xl border p-3 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1"><Sparkles className="h-3.5 w-3.5" /> تحلیل هوش مصنوعی</span>
            <span className={data.dataSources.aiEnhancement ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>
              {data.dataSources.aiEnhancement ? "موجود" : "غیرفعال/در دسترس نیست"}
            </span>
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
        <p className="text-[10px] text-muted-foreground leading-6">
          <Globe className="inline h-4 w-4 ml-1" />
          اعداد این داشبورد فقط از ممیزی فنی خود سایت به دست می‌آیند. تا زمان اتصال رسمی، هیچ داده‌ای به‌عنوان کلیک، رتبه یا امتیاز Google نمایش داده نمی‌شود و تحلیل بدون کلید هوش مصنوعی هم به‌صورت قاعده‌محور ادامه دارد.
        </p>
      </section>

      {/* ── Fix proposals ───────────────────────────── */}
      <section className="rounded-2xl border bg-card overflow-hidden">
        <div className="p-4 border-b">
          <h3 className="font-black text-sm flex items-center gap-2"><Wrench className="h-4 w-4" /> پیشنهادهای اصلاح</h3>
          <p className="text-[10px] text-muted-foreground mt-1">
            نیازمند بررسی: {faNum(data.fixes.pendingReview)} · در صف اصلاح خودکار: {faNum(data.fixes.autoSafePending)} · تأییدشده: {faNum(data.fixes.verified)} · بازگردانی‌شده: {faNum(data.fixes.rolledBack)}
          </p>
        </div>
        {data.fixes.recent.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-foreground">هنوز پیشنهادی ثبت نشده است.</div>
        ) : (
          <div className="divide-y">
            {data.fixes.recent.map((fix) => (
              <article key={fix.id} className="p-4 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={"rounded-full border px-2 py-0.5 text-[10px] font-bold " + (fix.kind === "AUTO_SAFE" ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300" : "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-300")}>
                        {fixKindLabel[fix.kind] ?? fix.kind}
                      </span>
                      <span className="rounded-full border border-muted bg-muted/40 px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                        {fixStatusLabel[fix.status] ?? fix.status}
                      </span>
                      {fix.aiEnhanced && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-violet-300 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:border-violet-900 dark:bg-violet-950/30 dark:text-violet-300">
                          <Bot className="h-3 w-3" /> توضیح هوش مصنوعی
                        </span>
                      )}
                    </div>
                    <h4 className="font-bold text-sm mt-2">{fix.title}</h4>
                    <p className="text-[10px] text-muted-foreground" dir="ltr">{fix.ruleId}</p>
                  </div>
                </div>
                {fix.proposedValue && (
                  <div className="rounded-xl bg-muted/50 p-3 text-xs leading-6">
                    <span className="font-bold">مقدار پیشنهادی: </span>{fix.proposedValue}
                  </div>
                )}
                {fix.explanation && <p className="text-xs text-muted-foreground leading-6">{fix.explanation}</p>}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] text-muted-foreground break-all" dir="ltr">{fix.url}</span>
                  <div className="flex gap-2">
                    {fix.status === "PROPOSED" && fix.targetType === "ARTICLE_EXCERPT" && (
                      <Button size="sm" variant="outline" disabled={fixAction.isPending} onClick={() => fixAction.mutate({ action: "fix.apply", id: fix.id })}>
                        <PlayCircle className="h-3.5 w-3.5 ml-1" /> اعمال
                      </Button>
                    )}
                    {["APPLIED", "VERIFIED"].includes(fix.status) && (
                      <Button size="sm" variant="ghost" disabled={fixAction.isPending} onClick={() => fixAction.mutate({ action: "fix.rollback", id: fix.id })}>
                        <RotateCcw className="h-3.5 w-3.5 ml-1" /> بازگردانی
                      </Button>
                    )}
                    {["PROPOSED", "FAILED", "ROLLED_BACK"].includes(fix.status) && (
                      <Button size="sm" variant="ghost" disabled={fixAction.isPending} onClick={() => fixAction.mutate({ action: "fix.reject", id: fix.id })}>
                        رد این پیشنهاد
                      </Button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* ── Open findings ───────────────────────────── */}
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

      {/* ── Timeline ───────────────────────────── */}
      <section className="rounded-2xl border bg-card overflow-hidden">
        <div className="p-4 border-b"><h3 className="font-black text-sm">خط زمانی فعالیت سیستم</h3></div>
        <div className="divide-y">
          {data.recentRuns.slice(0, 8).map((runItem) => {
            const runFixes = (() => {
              try {
                return runItem.summaryJson ? (JSON.parse(runItem.summaryJson).fixes ?? null) as { proposed?: number; autoApplied?: number; verified?: number } | null : null;
              } catch { return null; }
            })();
            return (
              <div key={runItem.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <p className="font-bold">{runTriggerLabel[runItem.trigger] ?? runItem.trigger}</p>
                  <p className="text-[10px] text-muted-foreground mt-1">{faDateTime(runItem.startedAt)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[10px]">
                  <span>صفحات: {faNum(runItem.fetchedPageCount)}</span>
                  <span>یافته‌ها: {faNum(runItem.findingCount)}</span>
                  {runFixes?.proposed ? <span>پیشنهادها: {faNum(runFixes.proposed)}</span> : null}
                  {runFixes?.autoApplied ? <span className="text-emerald-600 dark:text-emerald-400">اصلاح خودکار: {faNum(runFixes.autoApplied)}</span> : null}
                  {runItem.status === "COMPLETED" && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
                  {runItem.status === "FAILED" && <XCircle className="h-3.5 w-3.5 text-red-500" />}
                  {runItem.status === "RUNNING" && <Clock3 className="h-3.5 w-3.5 text-amber-500 animate-pulse" />}
                </div>
              </div>
            );
          })}
          {data.fixes.recent.filter((fix) => ["VERIFIED", "ROLLED_BACK", "FAILED"].includes(fix.status)).slice(0, 6).map((fix) => (
            <div key={"fix-" + fix.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <p className="font-bold flex items-center gap-1.5"><Cpu className="h-3.5 w-3.5 text-primary" /> {fixKindLabel[fix.kind] ?? fix.kind} — {fixStatusLabel[fix.status] ?? fix.status}</p>
                <p className="text-[10px] text-muted-foreground mt-1 break-all" dir="ltr">{fix.url}</p>
              </div>
              <span className="text-[10px] text-muted-foreground">{faDateTime(fix.verifiedAt ?? fix.rolledBackAt ?? fix.createdAt)}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="rounded-xl border border-amber-300/70 bg-amber-50/60 dark:bg-amber-950/20 p-3 text-[11px] leading-6 text-muted-foreground">
        <ShieldCheck className="inline h-4 w-4 ml-1 text-amber-600" />
        مرزهای امنیتی: فقط «توضیحات متای خالی مقالات» به‌صورت خودکار، با ذخیرهٔ مقدار قبلی، ثبت در سابقه، اعتبارسنجی مجدد صفحه و بازگردانی خودکار اصلاح می‌شود.
        هیچ قیمت، متراژ، سند، نشانی، مشخصات ملک یا اطلاعات ثبت‌شده توسط کاربران هرگز تغییر نمی‌کند و هیچ آمار جعلی ساخته نمی‌شود.
        تغییرات Canonical، Robots، Sitemap، Redirect و محتوای آگهی‌ها فقط به‌صورت پیشنهاد برای تأیید مدیر ثبت می‌شوند.
        {lastFixes?.autoApplied ? ` در آخرین اجرا ${faNum(lastFixes.autoApplied)} اصلاح خودکار انجام شد.` : ""}
      </div>
    </div>
  );
}
