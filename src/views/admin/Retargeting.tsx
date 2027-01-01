"use client";

/**
 * بخش «بازاریابی هوشمند و بازگشت مشتری» — پنل مدیریت ویلاسنتو.
 *
 * ۱۲ زیربخش طبق الزامات: نمای کمپین‌ها، مخاطبان، تحلیل رویدادها، پیکربندی
 * FCM، پیکربندی OneSignal، یکپارچگی GA4، پیکربندی تلگرام، پیکربندی بله،
 * قالب‌های اعلان، تاریخچه ارسال، مدیریت رضایت کاربران، سلامت ارائه‌دهندگان.
 *
 * قرارداد امنیتی: هیچ کلید خصوصی در هیچ پاسخی برنمی‌گردد — فقط وضعیت
 * configured/enabled و شناسه‌های عمومی (کلید عمومی VAPID، AppId OneSignal).
 */

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faNum, faDateTime, todayStr } from "@/lib/fa";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { JalaliDateTimePicker } from "@/components/site/JalaliDateTimePicker";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  Megaphone, Users, BarChart3, Flame, Radio, Target, MessagesSquare,
  LayoutTemplate, History, ShieldCheck, Activity, RefreshCw, Play, Square,
  Trash2, Send, Sparkles,
} from "lucide-react";
import { SkeletonList } from "@/components/loading/skeletons";
import { ErrorState } from "@/components/site/misc";

// ───────────────────────── Server contract types ─────────────────────────

type ProviderStatus = {
  id: string; label: string; channel: string;
  configured: boolean; enabled: boolean;
  activeSubs?: number; boundChats?: number;
  lastOkAt?: string | null; lastError?: string | null;
};

type CampaignRow = {
  id: string; name: string; status: string; audienceSlug: string; templateKey: string;
  channels: string; campaignIdShort: string; scheduledAt: string | null;
  startedAt: string | null; completedAt: string | null;
  sentCount: number; failedCount: number; clickedCount: number; createdAt: string;
};

type AudienceRow = {
  slug: string; name: string; description: string; kind: string;
  userCount: number | null;
};

type TemplateRow = {
  id: string; key: string; channel: string; title: string; body: string;
  urlTemplate: string; enabled: boolean;
};

type Overview = {
  settings: {
    pushProviderSetting: string; activePushProvider: string | null;
    pushEnabled: boolean; anonymousPush: boolean; telegramEnabled: boolean;
    baleEnabled: boolean; inAppEnabled: boolean; frequencyCapPerDay: number;
    schedulerEnabled: boolean; schedulerHour: number; schedulerMinute: number;
  };
  clientConfig: {
    webpush: { vapidPublicKey: string | null };
    fcm: { apiKey: string; projectId: string; appId: string } | null;
    onesignal: { appId: string | null };
    ga4MeasurementId: string | null;
  };
  providers: ProviderStatus[];
  onesignalFreePlanNotes: {
    webPushSubscribersPerSend: number; mobileMauCap: number; paidFeaturesToAvoid: string[];
  };
  campaigns: CampaignRow[];
  deliveryStats: { status: string; count: number }[];
  eventStats: { name: string; count: number }[];
  consents: number;
  preferenceUsers: number;
};

type EventCatalogRow = { name: string; ga4Params: string[]; label: string };

// ───────────────────────── Small shared pieces ─────────────────────────

function StatusDot({ ok }: { ok: boolean }) {
  return <span className={cn("inline-block size-2 rounded-full", ok ? "bg-emerald-500" : "bg-zinc-400")} />;
}

function KV({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-background px-3 py-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-bold text-left">{value}</span>
    </div>
  );
}

function ProviderCard({ provider, onProbe, probing }: {
  provider: ProviderStatus; onProbe?: () => void; probing?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-bold">
          <StatusDot ok={provider.configured && provider.enabled} /> {provider.label}
        </span>
        <Badge variant={provider.configured ? "default" : "outline"} className="text-[10px]">
          {provider.configured ? (provider.enabled ? "فعال" : "آماده") : "بدون پیکربندی"}
        </Badge>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
        <span>کانال: {provider.channel}</span>
        {provider.activeSubs != null && <span>اشتراک فعال: {faNum(provider.activeSubs)}</span>}
        {provider.boundChats != null && <span>چت متصل: {faNum(provider.boundChats)}</span>}
        {provider.lastError && <span className="col-span-2 text-destructive truncate">آخرین خطا: {provider.lastError}</span>}
      </div>
      {onProbe && (
        <Button size="sm" variant="outline" className="mt-2 w-full text-[11px]" onClick={onProbe} disabled={probing}>
          <RefreshCw className={cn("size-3", probing && "animate-spin")} /> آزمایش اتصال
        </Button>
      )}
    </div>
  );
}

// ───────────────────────── 1) کمپین‌ها ─────────────────────────

function CampaignsTab() {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [audienceSlug, setAudienceSlug] = useState("");
  const [templateKey, setTemplateKey] = useState("campaign_generic");
  const [scheduledAt, setScheduledAt] = useState("");
  const [channels, setChannels] = useState<string[]>(["PUSH", "IN_APP"]);

  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-campaigns"],
    queryFn: () => api.get<{ campaigns: CampaignRow[]; audiences: AudienceRow[]; templates: TemplateRow[] }>("/api/admin/retargeting?view=campaigns"),
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["admin-retargeting-campaigns"] });
    void qc.invalidateQueries({ queryKey: ["admin-retargeting-overview"] });
  };

  const act = useMutation({
    mutationFn: (vars: { action: string; id?: string; data?: Record<string, unknown> }) =>
      api.post<{ ok: boolean; result?: unknown }>("/api/admin/retargeting", { action: vars.action, id: vars.id, data: vars.data }),
    onSuccess: (_res, vars) => {
      toast.success({
        create: "کمپین ساخته شد", start: "کمپین اجرا شد", stop: "کمپین متوقف شد",
        schedule: "زمان‌بندی ذخیره شد", delete: "کمپین حذف شد",
      }[vars.action as "create" | "start" | "stop" | "schedule" | "delete"] ?? "انجام شد");
      invalidate();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const create = useMutation({
    mutationFn: () => api.post<{ ok: boolean }>("/api/admin/retargeting", {
      action: "campaign.create",
      data: { name, audienceSlug, templateKey, channels, scheduledAt: scheduledAt || null },
    }),
    onSuccess: () => { toast.success("کمپین ساخته شد"); setName(""); setScheduledAt(""); invalidate(); },
    onError: (e) => toast.error((e as Error).message),
  });

  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  const toggleChannel = (c: string) =>
    setChannels((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]));

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border/60 bg-card p-4">
        <h3 className="text-sm font-black">کمپین جدید</h3>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Input placeholder="نام کمپین" value={name} onChange={(e) => setName(e.target.value)} />
          <select
            className="h-9 rounded-xl border border-border bg-background px-3 text-xs"
            value={audienceSlug}
            onChange={(e) => setAudienceSlug(e.target.value)}
          >
            <option value="">— انتخاب مخاطب —</option>
            {data.audiences.filter((a) => a.kind === "first_party").map((a) => (
              <option key={a.slug} value={a.slug}>{a.name} ({a.userCount ?? "…"} کاربر)</option>
            ))}
          </select>
          <select
            className="h-9 rounded-xl border border-border bg-background px-3 text-xs"
            value={templateKey}
            onChange={(e) => setTemplateKey(e.target.value)}
          >
            {data.templates.map((t) => <option key={t.key} value={t.key}>{t.key}</option>)}
          </select>
          <JalaliDateTimePicker
            value={scheduledAt}
            onChange={setScheduledAt}
            minDate={todayStr()}
            label="زمان اجرای کمپین"
            className="sm:col-span-2"
          />
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {["PUSH", "TELEGRAM", "BALE", "IN_APP"].map((c) => (
            <button
              key={c}
              onClick={() => toggleChannel(c)}
              className={cn(
                "rounded-xl border px-3 py-1.5 text-[11px] font-bold",
                channels.includes(c) ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"
              )}
            >
              {c}
            </button>
          ))}
        </div>
        <Button
          className="mt-3 w-full sm:w-auto"
          disabled={!name.trim() || !audienceSlug || create.isPending}
          onClick={() => create.mutate()}
        >
          <Sparkles className="size-4" /> ساخت کمپین
        </Button>
      </div>

      <div className="space-y-2">
        {data.campaigns.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">هنوز کمپینی ساخته نشده است.</p>}
        {data.campaigns.map((c) => {
          let ch: string[] = [];
          try { ch = JSON.parse(c.channels) as string[]; } catch { /* default */ }
          return (
            <div key={c.id} className="rounded-2xl border border-border/60 bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold">{c.name} <span className="text-[10px] text-muted-foreground">({c.campaignIdShort})</span></p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    مخاطب: {c.audienceSlug} · قالب: {c.templateKey} · کانال‌ها: {ch.join("، ")}
                  </p>
                </div>
                <Badge variant={c.status === "COMPLETED" ? "default" : c.status === "RUNNING" ? "secondary" : "outline"} className="text-[10px]">
                  {c.status}
                </Badge>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                <span>ارسال: {faNum(c.sentCount)}</span>
                <span>ناموفق: {faNum(c.failedCount)}</span>
                <span>کلیک: {faNum(c.clickedCount)}</span>
                {c.scheduledAt && <span>زمان‌بندی: {faDateTime(c.scheduledAt)}</span>}
                <div className="flex gap-1.5">
                  {(c.status === "DRAFT" || c.status === "SCHEDULED") && (
                    <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => act.mutate({ action: "start", id: c.id })}>
                      <Play className="size-3" /> اجرا
                    </Button>
                  )}
                  {c.status === "RUNNING" && (
                    <Button size="sm" variant="destructive" className="h-7 text-[11px]" onClick={() => act.mutate({ action: "stop", id: c.id })}>
                      <Square className="size-3" /> توقف فوری
                    </Button>
                  )}
                  {c.status !== "RUNNING" && (
                    <>
                      <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => act.mutate({ action: "schedule", id: c.id, data: { scheduledAt: new Date(Date.now() + 86_400_000).toISOString() } })}>
                        زمان‌بندی +۲۴س
                      </Button>
                      <Button aria-label="حذف" size="sm" variant="ghost" className="h-7 text-[11px] text-destructive" onClick={() => act.mutate({ action: "delete", id: c.id })}>
                        <Trash2 className="size-3" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────────── 2) مخاطبان ─────────────────────────

function AudiencesTab() {
  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-campaigns"],
    queryFn: () => api.get<{ audiences: AudienceRow[] }>("/api/admin/retargeting?view=campaigns"),
  });
  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        مخاطبان از داده‌های واقعی سامانه (نشان‌ها، بازدیدها، سرنخ‌ها، رزروها) ساخته می‌شوند — بدون ارسال داده به سرویس بیرونی.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {data.audiences.map((a) => (
          <div key={a.slug} className="rounded-2xl border border-border/60 bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold">{a.name}</span>
              <Badge variant={a.kind === "first_party" ? "default" : "outline"} className="text-[10px]">
                {a.kind === "first_party" ? "اول‌طرف" : "GA4"}
              </Badge>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">{a.description}</p>
            {a.userCount != null && (
              <p className="mt-2 text-xs font-bold text-primary">{faNum(a.userCount)} کاربر</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────── 3) تحلیل رویدادها ─────────────────────────

function EventsTab() {
  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-events"],
    queryFn: () => api.get<{ stats: { day: string; name: string; count: number }[]; recent: { id: string; name: string; channel: string; createdAt: string }[]; catalog: EventCatalogRow[] }>("/api/admin/retargeting?view=events&days=14"),
  });
  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  const byName = new Map<string, number>();
  for (const row of data.stats) byName.set(row.name, (byName.get(row.name) ?? 0) + row.count);
  const total14d = [...byName.values()].reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        رویدادها در کتابخانه اول‌طرف (Prisma) ذخیره می‌شوند و همان ۱۴ نام به GA4 نیز ارسال می‌شود.
        مجموع ۱۴ روز اخیر: <b>{faNum(total14d)}</b>
      </p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {data.catalog.map((row) => (
          <div key={row.name} className="rounded-2xl border border-border/60 bg-card p-3">
            <p className="text-xs font-bold">{row.label}</p>
            <p className="mt-0.5 font-mono text-[10px] text-muted-foreground" dir="ltr">{row.name}</p>
            <p className="mt-2 text-lg font-black text-primary">{faNum(byName.get(row.name) ?? 0)}</p>
          </div>
        ))}
      </div>
      <div className="rounded-2xl border border-border/60 bg-card p-3">
        <h4 className="text-xs font-black">رویدادهای اخیر</h4>
        <div className="mt-2 max-h-48 space-y-1 overflow-y-auto">
          {data.recent.slice(0, 30).map((e) => (
            <div key={e.id} className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="font-mono" dir="ltr">{e.name}</span>
              <span>{faDateTime(e.createdAt)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── 4-8) ارائه‌دهندگان ─────────────────────────

function PushProviderTab() {
  const qc = useQueryClient();
  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-overview"],
    queryFn: () => api.get<Overview>("/api/admin/retargeting"),
  });
  const update = useMutation({
    mutationFn: (patch: Record<string, string>) =>
      api.post<{ ok: boolean }>("/api/admin/retargeting", { action: "settings.update", values: patch }),
    onSuccess: () => {
      toast.success("تنظیمات ذخیره شد");
      void qc.invalidateQueries({ queryKey: ["admin-retargeting-overview"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  const s = data.settings;

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-border/60 bg-card p-4">
        <h3 className="text-sm font-black">ارائه‌دهنده فعال Web Push</h3>
        <p className="mt-1 text-[11px] text-muted-foreground">
          فقط یک ارائه‌دهنده در هر لحظه فعال است؛ دستگاه‌ها هرگز با دو ارائه‌دهنده ثبت نمی‌شوند.
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {[
            { id: "webpush", label: "وب‌پوش بومی VAPID (پیش‌فرض بدون هزینه)" },
            { id: "fcm", label: "Firebase Cloud Messaging" },
            { id: "onesignal", label: "OneSignal" },
            { id: "disabled", label: "غیرفعال" },
          ].map((opt) => (
            <button
              key={opt.id}
              onClick={() => update.mutate({ "retargeting.pushProvider": opt.id })}
              className={cn(
                "rounded-xl border px-3 py-2.5 text-right text-xs font-bold",
                s.pushProviderSetting === opt.id ? "border-primary bg-primary/10 text-primary" : "border-border/60 text-muted-foreground"
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between rounded-xl border border-border/60 bg-background px-3 py-2">
            <span className="text-xs font-bold">وب‌پوش فعال باشد</span>
            <Switch checked={s.pushEnabled} onCheckedChange={(v) => update.mutate({ "retargeting.pushEnabled": String(v) })} />
          </div>
          <div className="flex items-center justify-between rounded-xl border border-border/60 bg-background px-3 py-2">
            <span className="text-xs font-bold">اشتراک پوش برای کاربران مهمان (مهمان ناشناس)</span>
            <Switch checked={s.anonymousPush} onCheckedChange={(v) => update.mutate({ "retargeting.anonymousPush": String(v) })} />
          </div>
          <div className="flex items-center justify-between rounded-xl border border-border/60 bg-background px-3 py-2">
            <span className="text-xs font-bold">زمان‌بند خودکار (کمپین‌های زمان‌بندی‌شده)</span>
            <Switch checked={s.schedulerEnabled} onCheckedChange={(v) => update.mutate({ "retargeting.schedulerEnabled": String(v) })} />
          </div>
          <KV label="سقف ارسال روزانه برای هر کاربر" value={faNum(s.frequencyCapPerDay)} />
          <KV label="ارائه‌دهنده مؤثر فعلی" value={s.activePushProvider ?? "هیچ (بدون کلید)"} />
        </div>
      </div>
    </div>
  );
}

function FcmTab() {
  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-overview"],
    queryFn: () => api.get<Overview>("/api/admin/retargeting"),
  });
  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  const provider = data.providers.find((p) => p.id === "fcm");
  const cfg = data.clientConfig.fcm;
  return (
    <div className="space-y-3 text-xs">
      <ProviderCard provider={provider!} />
      <div className="rounded-2xl border border-border/60 bg-card p-4 space-y-2">
        <h3 className="text-sm font-black">متغیرهای محیطی لازم</h3>
        <KV label="FIREBASE_SERVICE_ACCOUNT_B64 (فقط سرور — JSON حساب سرویس)" value={cfg ? "تنظیم شده" : "تنظیم نشده"} />
        <KV label="NEXT_PUBLIC_FIREBASE_* (پیکربندی وب عمومی)" value={cfg ? `پروژه: ${cfg.projectId}` : "تنظیم نشده"} />
        <p className="rounded-xl bg-muted p-2.5 text-[11px] leading-5">
          کلید خصوصی حساب سرویس هرگز به مرورگر یا پایگاه داده منتقل نمی‌شود. مستندات کامل:
          docs/retargeting/fcm.md — برای تست واقعی از شبکه ایران، دکمه «آزمایش اتصال» در بخش سلامت ارائه‌دهندگان را ببینید.
        </p>
      </div>
    </div>
  );
}

function OneSignalTab() {
  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-overview"],
    queryFn: () => api.get<Overview>("/api/admin/retargeting"),
  });
  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  const provider = data.providers.find((p) => p.id === "onesignal");
  const notes = data.onesignalFreePlanNotes;
  return (
    <div className="space-y-3 text-xs">
      <ProviderCard provider={provider!} />
      <div className="rounded-2xl border border-border/60 bg-card p-4 space-y-2">
        <h3 className="text-sm font-black">محدودیت‌های پلن رایگان (بررسی‌شده ۲۰۲۶-۱۲)</h3>
        <KV label="سقف مشترکین وب‌پوش در هر ارسال" value={faNum(notes.webPushSubscribersPerSend)} />
        <KV label="سقف MAU پوش موبایل (از ۲۰۲۶-۱۰)" value={faNum(notes.mobileMauCap)} />
        <KV label="AppId عمومی" value={data.clientConfig.onesignal.appId ?? "تنظیم نشده"} />
        <p className="rounded-xl bg-muted p-2.5 text-[11px] leading-5">
          این یکپارچگی فقط قابلیت‌های پلن رایگان را استفاده می‌کند؛ قابلیت‌های پولی
          ({notes.paidFeaturesToAvoid.join("، ")}) فعال نمی‌شوند. مستندات: docs/retargeting/onesignal.md
        </p>
      </div>
    </div>
  );
}

function Ga4Tab() {
  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-events"],
    queryFn: () => api.get<{ catalog: EventCatalogRow[] }>("/api/admin/retargeting?view=events&days=14"),
  });
  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-2xl border border-border/60 bg-card p-4 space-y-2">
        <h3 className="text-sm font-black flex items-center gap-2"><BarChart3 className="size-4 text-primary" /> یکپارچگی GA4</h3>
        <p className="text-[11px] leading-5 text-muted-foreground">
          از همان پراپرتی موجود GA4 استفاده می‌شود (شناسه از متغیر محیطی GOOGLE_ANALYTICS_ID) —
          پراپرتی جدیدی ساخته نمی‌شود و اسکریپت GA4 دوبار بارگذاری نمی‌شود. GA4 فقط
          آینه تحلیلی است؛ کتابخانه اول‌طرف مرجع عملیاتی است و به‌تنهایی امکان
          بازاریابی مجدد رایگان به بازدیدکنندگان قبلی را فراهم نمی‌کند.
        </p>
        <div className="grid gap-1.5">
          {data.catalog.map((row) => (
            <div key={row.name} className="flex items-center justify-between rounded-xl border border-border/60 bg-background px-3 py-1.5">
              <span className="font-bold">{row.label}</span>
              <span className="font-mono text-[10px] text-muted-foreground" dir="ltr">{row.name}</span>
            </div>
          ))}
        </div>
        <p className="rounded-xl bg-muted p-2.5 text-[11px] leading-5">
          راهنمای ساخت ۸ مخاطب GA4: docs/retargeting/ga4-audiences.md — پارامترهای مجاز فقط:
          listing_id، listing_type، transaction_type، region_id، campaign_id، notification_channel.
          هیچ داده شخصی (تلفن/ایمیل/نام) به GA4 ارسال نمی‌شود.
        </p>
      </div>
    </div>
  );
}

function MessengerTab({ provider }: { provider: "telegram" | "bale" }) {
  const qc = useQueryClient();
  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-overview"],
    queryFn: () => api.get<Overview>("/api/admin/retargeting"),
  });
  const update = useMutation({
    mutationFn: (patch: Record<string, string>) =>
      api.post<{ ok: boolean }>("/api/admin/retargeting", { action: "settings.update", values: patch }),
    onSuccess: () => {
      toast.success("ذخیره شد");
      void qc.invalidateQueries({ queryKey: ["admin-retargeting-overview"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const probe = useMutation({
    mutationFn: () => api.post<{ results: Record<string, { ok: boolean; detail: string }> }>("/api/admin/retargeting", { action: "provider.probe" }),
    onSuccess: (res) => toast[res.results[provider]?.ok ? "success" : "error"](res.results[provider]?.detail ?? ""),
    onError: (e) => toast.error((e as Error).message),
  });
  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  const p = data.providers.find((x) => x.id === provider)!;
  const key = provider === "telegram" ? "retargeting.telegramEnabled" : "retargeting.baleEnabled";
  return (
    <div className="space-y-3 text-xs">
      <ProviderCard provider={p} onProbe={() => probe.mutate()} probing={probe.isPending} />
      <div className="rounded-2xl border border-border/60 bg-card p-4 space-y-2">
        <div className="flex items-center justify-between rounded-xl border border-border/60 bg-background px-3 py-2">
          <span className="text-xs font-bold">اعلان‌های بازاریابی از طریق {p.label}</span>
          <Switch checked={p.enabled} onCheckedChange={(v) => update.mutate({ [key]: String(v) })} />
        </div>
        <p className="rounded-xl bg-muted p-2.5 text-[11px] leading-5">
          اتصال کاربران از طریق کد یک‌بارمصرف در صفحه حساب کاربری انجام می‌شود (‎/start CODE‎) و
          ارسال‌ها از Outbox موجود ربات‌ها با تکرار و جلوگیری از تکرار استفاده می‌کنند.
          کاربر می‌تواند با دستور /stop اشتراک را لغو کند. اشتراک تلگرام و بله کاملاً مستقل است.
        </p>
      </div>
    </div>
  );
}

// ───────────────────────── 9) قالب‌ها ─────────────────────────

function TemplatesTab() {
  const qc = useQueryClient();
  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-campaigns"],
    queryFn: () => api.get<{ templates: TemplateRow[] }>("/api/admin/retargeting?view=campaigns"),
  });
  const [editing, setEditing] = useState<TemplateRow | null>(null);

  const save = useMutation({
    mutationFn: (t: TemplateRow) => api.post<{ ok: boolean }>("/api/admin/retargeting", {
      action: "template.save",
      data: { key: t.key, title: t.title, body: t.body, urlTemplate: t.urlTemplate, enabled: t.enabled },
    }),
    onSuccess: () => {
      toast.success("قالب ذخیره شد");
      setEditing(null);
      void qc.invalidateQueries({ queryKey: ["admin-retargeting-campaigns"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  return (
    <div className="space-y-2 text-xs">
      <p className="text-muted-foreground">
        متغیرها: {"{title} {region} {price} {code} {url} {body}"} — مقادیر به‌صورت امن escape می‌شوند.
      </p>
      {data.templates.map((t) => (
        <div key={t.id} className="rounded-2xl border border-border/60 bg-card p-3">
          {editing?.id === t.id ? (
            <div className="space-y-2">
              <Input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="عنوان" />
              <textarea
                className="min-h-20 w-full rounded-xl border border-border bg-background p-3 text-xs"
                value={editing.body}
                onChange={(e) => setEditing({ ...editing, body: e.target.value })}
                placeholder="متن اعلان"
              />
              <Input value={editing.urlTemplate} onChange={(e) => setEditing({ ...editing, urlTemplate: e.target.value })} placeholder="/property/{code}" dir="ltr" />
              <div className="flex gap-2">
                <Button size="sm" disabled={save.isPending} onClick={() => save.mutate(editing)}>ذخیره</Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>انصراف</Button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold font-mono text-[11px]" dir="ltr">{t.key}</span>
                <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setEditing(t)}>ویرایش</Button>
              </div>
              <p className="mt-1.5 font-bold">{t.title}</p>
              <p className="mt-0.5 text-muted-foreground">{t.body}</p>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

// ───────────────────────── 10) تاریخچه ارسال ─────────────────────────

function DeliveriesTab() {
  const [status, setStatus] = useState("ALL");
  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-deliveries", status],
    queryFn: () => api.get<{
      items: {
        id: string; channel: string; provider: string; targetMask: string | null;
        eventKey: string; status: string; retries: number; error: string | null;
        sentAt: string | null; clickedAt: string | null; createdAt: string;
      }[]; total: number; page: number;
    }>(`/api/admin/retargeting?view=deliveries&status=${status}&page=1`),
  });
  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap gap-1.5">
        {["ALL", "SENT", "FAILED", "QUEUED", "CLICKED", "INVALID", "SKIPPED"].map((s) => (
          <button
            key={s}
            onClick={() => setStatus(s)}
            className={cn(
              "rounded-xl border px-3 py-1.5 text-[11px] font-bold",
              status === s ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"
            )}
          >
            {s}
          </button>
        ))}
      </div>
      <p className="text-muted-foreground">مجموع: {faNum(data.total)} رکورد — شناسه‌های هدف به‌صورت ماسک‌شده نمایش داده می‌شوند.</p>
      <div className="max-h-[28rem] space-y-1.5 overflow-y-auto">
        {data.items.map((d) => (
          <div key={d.id} className="rounded-xl border border-border/60 bg-card p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[10px]" dir="ltr">{d.eventKey} · {d.provider} · {d.channel}</span>
              <Badge variant={d.status === "SENT" || d.status === "CLICKED" ? "default" : d.status === "FAILED" || d.status === "INVALID" ? "destructive" : "outline"} className="text-[10px]">
                {d.status}
              </Badge>
            </div>
            <div className="mt-1 flex flex-wrap gap-3 text-[10px] text-muted-foreground">
              <span>هدف: {d.targetMask ?? "—"}</span>
              <span>تلاش: {faNum(d.retries)}</span>
              <span>{faDateTime(d.createdAt)}</span>
            </div>
            {d.error && <p className="mt-1 text-[10px] text-destructive">{d.error}</p>}
          </div>
        ))}
        {data.items.length === 0 && <p className="py-6 text-center text-muted-foreground">رکوردی یافت نشد.</p>}
      </div>
    </div>
  );
}

// ───────────────────────── 11) رضایت کاربران ─────────────────────────

function ConsentsTab() {
  const qc = useQueryClient();
  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-consents"],
    queryFn: () => api.get<{
      items: {
        id: string; userId: string | null; userName: string | null; userPhone: string | null;
        anonymous: boolean; baseConsent: boolean; pushOptIn: boolean;
        grantedAt: string; revokedAt: string | null; policyVersion: string;
      }[]; total: number;
    }>("/api/admin/retargeting?view=consents&page=1"),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean }>("/api/admin/retargeting", { action: "consent.revoke", id }),
    onSuccess: () => {
      toast.success("رضایت لغو شد");
      void qc.invalidateQueries({ queryKey: ["admin-retargeting-consents"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  return (
    <div className="space-y-3 text-xs">
      <p className="text-muted-foreground">مجموع رکوردهای رضایت: {faNum(data.total)} — بدون رضایت صریح هیچ اعلانی ارسال نمی‌شود.</p>
      <div className="max-h-[28rem] space-y-1.5 overflow-y-auto">
        {data.items.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-card p-2.5">
            <div>
              <p className="font-bold">
                {c.anonymous ? "مهمان (بی‌نام)" : `${c.userName ?? "—"} ${c.userPhone ? `· ${faNum(c.userPhone)}` : ""}`}
              </p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                {faDateTime(c.grantedAt)} · نسخه سیاست {faNum(c.policyVersion)}
                {c.revokedAt ? ` · لغو شده در ${faDateTime(c.revokedAt)}` : ""}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {c.pushOptIn && <Badge className="text-[10px]">پوش</Badge>}
              {!c.revokedAt && !c.anonymous && (
                <Button size="sm" variant="ghost" className="h-7 text-[11px] text-destructive" onClick={() => revoke.mutate(c.id)}>
                  لغو رضایت
                </Button>
              )}
            </div>
          </div>
        ))}
        {data.items.length === 0 && <p className="py-6 text-center text-muted-foreground">رکوردی یافت نشد.</p>}
      </div>
    </div>
  );
}

// ───────────────────────── 12) سلامت ارائه‌دهندگان ─────────────────────────

function HealthTab() {
  const qc = useQueryClient();
  const { data, isError, refetch } = useQuery({
    queryKey: ["admin-retargeting-overview"],
    queryFn: () => api.get<Overview>("/api/admin/retargeting"),
  });
  const [results, setResults] = useState<Record<string, { ok: boolean; detail: string }> | null>(null);
  const probe = useMutation({
    mutationFn: () => api.post<{ results: Record<string, { ok: boolean; detail: string }> }>("/api/admin/retargeting", { action: "provider.probe" }),
    onSuccess: (res) => { setResults(res.results); void qc.invalidateQueries({ queryKey: ["admin-retargeting-overview"] }); },
    onError: (e) => toast.error((e as Error).message),
  });
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean }>("/api/admin/retargeting", {
      action: "push.test",
      data: { title: "پیام آزمایشی بازاریابی هوشمند", body: "اگر این پیام را می‌بینید، مسیر ارسال فعال است." },
    }),
    onSuccess: () => toast.success("پیام آزمایشی برای حساب شما ارسال شد"),
    onError: (e) => toast.error((e as Error).message),
  });
  const sweep = useMutation({
    mutationFn: () => api.post<{ ok: boolean }>("/api/admin/retargeting", { action: "subscriptions.cleanup" }),
    onSuccess: () => toast.success("پاک‌سازی اشتراک‌های بی‌اعتبار انجام شد"),
    onError: (e) => toast.error((e as Error).message),
  });
  if (!data) return isError
    ? <ErrorState title="دریافت اطلاعات بازاریابی مجدد ناموفق بود" onRetry={() => void refetch()} compact />
    : <SkeletonList className="" itemClassName="h-64 rounded-2xl" />;
  return (
    <div className="space-y-3 text-xs">
      <div className="grid gap-2 sm:grid-cols-2">
        {data.providers.map((p) => <ProviderCard key={p.id} provider={p} />)}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={probe.isPending} onClick={() => probe.mutate()}>
          <RefreshCw className={cn("size-3.5", probe.isPending && "animate-spin")} /> آزمایش اتصال همه ارائه‌دهندگان
        </Button>
        <Button size="sm" variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
          <Send className="size-3.5" /> ارسال پیام آزمایشی به من
        </Button>
        <Button size="sm" variant="outline" disabled={sweep.isPending} onClick={() => sweep.mutate()}>
          پاک‌سازی اشتراک‌های بی‌اعتبار
        </Button>
      </div>
      {results && (
        <div className="rounded-2xl border border-border/60 bg-card p-3 space-y-1.5">
          {Object.entries(results).map(([id, r]) => (
            <div key={id} className="flex items-start justify-between gap-3 rounded-xl bg-background px-3 py-2">
              <span className="font-bold"><StatusDot ok={r.ok} /> {id}</span>
              <span className={cn("text-left text-[11px]", r.ok ? "text-emerald-600" : "text-destructive")}>{r.detail}</span>
            </div>
          ))}
        </div>
      )}
      <p className="rounded-xl bg-muted p-2.5 text-[11px] leading-5">
        آزمایش اتصال، دسترسی واقعی شبکه سرور به هر ارائه‌دهنده را می‌سنجد — همان ابزار
        «تست از شبکه ایران» است. نتیجه هر پروب در docs/retargeting/testing-from-iran.md مستند شده است.
      </p>
    </div>
  );
}

// ───────────────────────── Section shell ─────────────────────────

const TABS = [
  { value: "campaigns", label: "کمپین‌ها", icon: Megaphone, element: <CampaignsTab /> },
  { value: "audiences", label: "مخاطبان", icon: Users, element: <AudiencesTab /> },
  { value: "events", label: "رویدادها", icon: BarChart3, element: <EventsTab /> },
  { value: "push-provider", label: "ارائه‌دهنده پوش", icon: Radio, element: <PushProviderTab /> },
  { value: "fcm", label: "FCM", icon: Flame, element: <FcmTab /> },
  { value: "onesignal", label: "OneSignal", icon: Target, element: <OneSignalTab /> },
  { value: "ga4", label: "GA4", icon: Activity, element: <Ga4Tab /> },
  { value: "telegram", label: "تلگرام", icon: MessagesSquare, element: <MessengerTab provider="telegram" /> },
  { value: "bale", label: "بله", icon: MessagesSquare, element: <MessengerTab provider="bale" /> },
  { value: "templates", label: "قالب‌ها", icon: LayoutTemplate, element: <TemplatesTab /> },
  { value: "deliveries", label: "تاریخچه ارسال", icon: History, element: <DeliveriesTab /> },
  { value: "consents", label: "رضایت کاربران", icon: ShieldCheck, element: <ConsentsTab /> },
  { value: "health", label: "سلامت ارائه‌دهندگان", icon: Activity, element: <HealthTab /> },
];

export function RetargetingSection() {
  return (
    <div className="space-y-4">
      <div className="rounded-3xl border border-border/70 bg-card p-4">
        <h2 className="flex items-center gap-2 text-lg font-black">
          <Megaphone className="size-5 text-primary" /> بازاریابی هوشمند و بازگشت مشتری
        </h2>
        <p className="mt-1 text-xs text-muted-foreground leading-5">
          کمپین‌های اول‌طرف، وب‌پوش (FCM / OneSignal / VAPID)، تلگرام و بله روی یک معماری
          رضایت‌محور مشترک. بدون رضایت صریح هیچ پیامی ارسال نمی‌شود و ارائه‌دهنده‌ها در صورت
          نبود پیکربندی، سامانه را از کار نمی‌اندازند.
        </p>
      </div>
      <Tabs defaultValue="campaigns" dir="rtl">
        <TabsList className="flex h-auto flex-wrap gap-1.5 overflow-x-auto bg-muted/40 p-1.5">
          {TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value} className="gap-1.5 text-xs">
              <t.icon className="size-3.5" /> {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map((t) => (
          <TabsContent key={t.value} value={t.value} className="mt-4">
            {t.element}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
