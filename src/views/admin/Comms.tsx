"use client";

import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faNum, faDateTime } from "@/lib/fa";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyStateInline } from "./Listings";
import { cn } from "@/lib/utils";
import {
  Send, ShieldCheck, KeyRound, Link2, RefreshCw, Trash2, Search,
  MessageSquare, Inbox, History, BellRing, Bot, Copy, CircleCheck, CircleAlert, Repeat,
} from "lucide-react";
import { SkeletonList } from "@/components/loading/skeletons";

// ───────────────────────── Types (server contract) ─────────────────────────

type ProviderStatus = {
  provider: string; label: string; enabled: boolean; configured: boolean;
  tokenMask: string | null; botId: string | null; botUsername: string | null; botName: string | null;
  webhookRegistered: boolean; webhookHint: string; status: string;
  lastOkAt: string | null; lastError: string | null; lastErrorAt: string | null;
  activeChats: number;
};

type Binding = {
  provider: string; chatId: string; userName: string | null; userPhone: string | null;
  role: string | null; connectedAt: string | null; lastSeenAt: string | null; status: string;
};

type BotsConfig = {
  encryptionReady: boolean;
  webhookBaseUrl: string;
  providers: ProviderStatus[];
  eventCatalog: { key: string; label: string; category: string; defaultEnabled: boolean }[];
  preferences: { provider: string; eventKey: string; enabled: boolean }[];
  bindings: Binding[];
};

type InboundRow = {
  id: string; provider: string; updateId: string; chatId: string | null;
  fromUsername: string | null; kind: string; text: string | null;
  processedAt: string | null; processError: string | null; createdAt: string;
};

type OutboxRow = {
  id: string; provider: string; eventKey: string; chatId: string | null; status: string;
  attempts: number; maxAttempts: number; nextAttemptAt: string | null; sentAt: string | null;
  lastError: string | null; createdAt: string; preview: string;
};

const CATEGORY_ORDER = ["users", "listings", "requests", "support", "finance", "security"] as const;
const CATEGORY_LABELS: Record<string, string> = {
  users: "کاربران", listings: "املاک", requests: "درخواست‌های مشتریان",
  support: "پشتیبانی آنلاین", finance: "پرداخت و امور مالی", security: "امنیت و سلامت سایت",
};

const EVENT_LABELS: Record<string, string> = {
  USER_REGISTERED: "ثبت‌نام کاربر جدید", AGENT_REGISTERED: "ثبت‌نام مشاور", OWNER_REGISTERED: "ثبت‌نام مالک",
  USER_PROFILE_UPDATED: "تغییر اطلاعات حساب", USER_RECOVERY_REQUEST: "درخواست بازیابی حساب",
  LISTING_CREATED: "ملک جدید", LISTING_SUBMITTED: "ارسال برای تأیید", LISTING_APPROVED: "تأیید ملک",
  LISTING_REJECTED: "رد ملک", LISTING_PUBLISHED: "انتشار ملک", LISTING_DISABLED: "غیرفعال شدن",
  LISTING_ARCHIVED: "آرشیو شدن", LISTING_EDITED: "ویرایش ملک", LISTING_REPORTED: "گزارش تخلف",
  CONTACT_REQUEST: "درخواست تماس", VISIT_REQUESTED: "درخواست بازدید", PROPERTY_REPORT_LEAD: "سرنخ ملک",
  SUPPORT_CONVERSATION_CREATED: "گفتگوی جدید", SUPPORT_NEW_CUSTOMER_MESSAGE: "پیام جدید مشتری",
  SUPPORT_AGENT_REPLIED: "پاسخ کارشناس", SUPPORT_ASSIGNED: "ارجاع به اپراتور",
  SUPPORT_CLOSED: "بسته شدن گفتگو", SUPPORT_UNANSWERED_WARNING: "هشدار بی‌پاسخ",
  PAYMENT_SUCCEEDED: "پرداخت موفق", PAYMENT_FAILED: "پرداخت ناموفق", REFUND_CREATED: "بازگشت وجه",
  SECURITY_LOGIN_SUSPICIOUS: "ورود مشکوک", SYSTEM_ERROR: "خطای سرور", UPLOAD_ERROR: "خطای آپلود",
  COMMAND_REPLY: "پاسخ دستور ربات",
};

const OUTBOX_STATUS: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "در صف", cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30" },
  SENDING: { label: "در حال ارسال", cls: "bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30" },
  SENT: { label: "ارسال‌شده", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30" },
  FAILED: { label: "ناموفق", cls: "bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/30" },
  SKIPPED: { label: "نادیده", cls: "bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border-zinc-500/30" },
};

const STATUS_DOT: Record<string, string> = {
  CONNECTED: "bg-emerald-500", ERROR: "bg-red-500", UNCONFIGURED: "bg-zinc-400", DISABLED: "bg-zinc-400",
};

// ───────────────────────── Main section ─────────────────────────

export function CommsSection() {
  const qc = useQueryClient();
  const [tab, setTab] = useState("bale");

  const { data, isLoading, error } = useQuery({
    queryKey: ["bots-config"],
    queryFn: () => api.get<BotsConfig>("/api/admin/bots?view=config"),
    refetchInterval: 30_000,
  });

  if (error) {
    return <div className="rounded-2xl border bg-card p-8 text-center text-sm text-muted-foreground">
      {(error as Error).message}
    </div>;
  }
  if (isLoading || !data) {
    return <div className="space-y-3" role="status" aria-busy="true"><span className="sr-only">در حال بارگذاری…</span><Skeleton className="h-12 rounded-xl" /><Skeleton className="h-64 rounded-2xl" /></div>;
  }

  const bale = data.providers.find((p) => p.provider === "BALE")!;
  const telegram = data.providers.find((p) => p.provider === "TELEGRAM")!;

  return (
    <div className="space-y-4">
      {!data.encryptionReady && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs leading-6">
          <b>کلید رمزنگاری تنظیم نشده است.</b> برای ذخیره امن توکن ربات‌ها، متغیر محیطی
          <code className="mx-1 rounded bg-muted px-1.5 py-0.5 font-bold" dir="ltr">BOT_TOKEN_ENCRYPTION_KEY</code>
          (۶۴ کاراکتر hex) باید در محیط سرور تنظیم شود. تا آن زمان ذخیره توکن غیرفعال است و هیچ توکنی به‌صورت ناامن ذخیره نمی‌شود.
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab} className="w-full">
        <TabsList className="grid w-full grid-cols-5 lg:w-auto lg:inline-grid rounded-xl">
          <TabsTrigger value="bale" className="gap-1.5 text-xs"><Bot className="h-3.5 w-3.5" /> بله</TabsTrigger>
          <TabsTrigger value="telegram" className="gap-1.5 text-xs"><Bot className="h-3.5 w-3.5" /> تلگرام</TabsTrigger>
          <TabsTrigger value="prefs" className="gap-1.5 text-xs"><BellRing className="h-3.5 w-3.5" /> اعلان‌ها</TabsTrigger>
          <TabsTrigger value="inbound" className="gap-1.5 text-xs"><Inbox className="h-3.5 w-3.5" /> دریافت پیام</TabsTrigger>
          <TabsTrigger value="history" className="gap-1.5 text-xs"><History className="h-3.5 w-3.5" /> سوابق</TabsTrigger>
        </TabsList>

        <TabsContent value="bale"><ProviderTab config={data} provider={bale} /></TabsContent>
        <TabsContent value="telegram"><ProviderTab config={data} provider={telegram} /></TabsContent>
        <TabsContent value="prefs"><PreferencesTab config={data} /></TabsContent>
        <TabsContent value="inbound"><InboundTab /></TabsContent>
        <TabsContent value="history"><HistoryTab /></TabsContent>
      </Tabs>
    </div>
  );
}

// ───────────────────────── Tabs 1 & 2: provider management ─────────────────────────

function ProviderTab({ config, provider }: { config: BotsConfig; provider: ProviderStatus }) {
  const qc = useQueryClient();
  const [token, setToken] = useState("");
  const [connectCode, setConnectCode] = useState<{ code: string; deepLink: string | null; expiresAt: string } | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["bots-config"] });
  };

  const act = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<{ ok?: boolean; message?: string; bot?: { username: string | null; name: string | null }; code?: string; deepLink?: string | null; expiresAt?: string; info?: Record<string, unknown>; queued?: number }>("/api/admin/bots", body),
    onSuccess: (res, vars) => {
      if (vars.action === "generate-connect-code" && res.code) {
        setConnectCode({ code: res.code, deepLink: res.deepLink ?? null, expiresAt: res.expiresAt ?? "" });
      } else if (vars.action === "verify-token") {
        toast.success(`ربات «${res.bot?.name ?? res.bot?.username ?? ""}» تأیید شد`);
      } else if (vars.action === "set-webhook") {
        toast.success(res.message ?? "وبهوک ثبت شد");
      } else if (vars.action === "test-message") {
        toast.success(`پیام آزمایشی برای ${faNum(res.queued ?? 0)} چت ارسال شد`);
      } else if (vars.action === "rotate-webhook-secret") {
        toast.success(res.message ?? "رمز وبهوک جدید تولید شد");
      } else {
        toast.success("انجام شد");
      }
      invalidate();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const bindings = config.bindings.filter((b) => b.provider === provider.provider);

  return (
    <div className="space-y-4">
      {/* status card */}
      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className={cn("h-2.5 w-2.5 rounded-full", STATUS_DOT[provider.status] ?? "bg-zinc-400")} />
            <div>
              <div className="font-black text-sm">ربات {provider.label}</div>
              <div className="text-[11px] text-muted-foreground">
                {provider.botUsername ? `@${provider.botUsername}` : "بدون توکن"} · {provider.status === "CONNECTED" ? "متصل" : provider.status === "ERROR" ? "خطا" : provider.status === "UNCONFIGURED" ? "تنظیم‌نشده" : provider.status}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground">فعال بودن ربات</span>
            <Switch
              checked={provider.enabled}
              disabled={!provider.configured || act.isPending}
              onCheckedChange={(v) => act.mutate({ action: "set-enabled", provider: provider.provider, enabled: v })}
            />
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px]">
          <StatLine label="توکن" value={provider.tokenMask ?? "—"} mono />
          <StatLine label="آخرین اتصال موفق" value={provider.lastOkAt ? faDateTime(provider.lastOkAt) : "—"} />
          <StatLine label="چت‌های متصل" value={faNum(provider.activeChats)} />
          <StatLine label="وبهوک" value={provider.webhookRegistered ? "ثبت‌شده" : "ثبت‌نشده"} />
        </div>
        {provider.lastError && (
          <div className="flex items-start gap-1.5 rounded-xl bg-red-500/10 border border-red-500/30 p-2.5 text-[11px] text-red-700 dark:text-red-400">
            <CircleAlert className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{provider.lastError}</span>
          </div>
        )}
      </div>

      {/* token form */}
      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <h3 className="text-sm font-black flex items-center gap-1.5"><KeyRound className="h-4 w-4 text-primary" /> توکن ربات</h3>
        <p className="text-[11px] text-muted-foreground leading-5">
          توکن را از {provider.provider === "BALE" ? "بخش ساخت ربات بله (BotFather بله)" : "BotFather تلگرام"} دریافت کنید. توکن با AES-256-GCM رمزنگاری و فقط روی سرور نگهداری می‌شود؛ در پاسخ‌های API هرگز کامل برنمی‌گردد.
        </p>
        <div className="flex flex-col sm:flex-row gap-2">
          <Input
            dir="ltr" className="font-mono text-xs" placeholder="123456789:AA…"
            value={token} onChange={(e) => setToken(e.target.value)}
          />
          <div className="flex gap-2 shrink-0">
            <Button size="sm" disabled={!token.trim() || act.isPending} onClick={() => { act.mutate({ action: "save-token", provider: provider.provider, token: token.trim() }); setToken(""); }}>
              ذخیره توکن
            </Button>
            <Button size="sm" variant="outline" disabled={!provider.configured || act.isPending} onClick={() => act.mutate({ action: "verify-token", provider: provider.provider })}>
              <RefreshCw className="h-3.5 w-3.5" /> بررسی با getMe
            </Button>
          </div>
        </div>
      </div>

      {/* connect + webhook actions */}
      <div className="rounded-2xl border bg-card p-4 space-y-3">
        <h3 className="text-sm font-black flex items-center gap-1.5"><Link2 className="h-4 w-4 text-primary" /> اتصال حساب مدیر و وبهوک</h3>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!provider.configured || act.isPending} onClick={() => act.mutate({ action: "generate-connect-code", provider: provider.provider })}>
            اتصال حساب مدیر
          </Button>
          <Button size="sm" variant="outline" disabled={!provider.configured || act.isPending} onClick={() => act.mutate({ action: "set-webhook", provider: provider.provider })}>
            ثبت وبهوک
          </Button>
          <Button size="sm" variant="outline" disabled={!provider.configured || act.isPending} onClick={() => act.mutate({ action: "webhook-info", provider: provider.provider })}>
            وضعیت وبهوک
          </Button>
          <Button size="sm" variant="outline" disabled={!provider.configured || act.isPending} onClick={() => act.mutate({ action: "delete-webhook", provider: provider.provider })}>
            حذف وبهوک
          </Button>
          <Button size="sm" variant="outline" disabled={!provider.configured || act.isPending} onClick={() => { if (confirm("رمز مسیر وبهوک عوض شود؟ وبهوک قبلی باطل می‌شود.")) act.mutate({ action: "rotate-webhook-secret", provider: provider.provider }); }}>
            تمدید رمز وبهوک
          </Button>
          <Button size="sm" variant="secondary" disabled={!provider.configured || act.isPending} onClick={() => act.mutate({ action: "test-message", provider: provider.provider })}>
            <Send className="h-3.5 w-3.5" /> پیام آزمایشی
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground leading-5">
          آدرس پایه وبهوک: <code dir="ltr" className="rounded bg-muted px-1 py-0.5">{config.webhookBaseUrl}</code> — مسیر پیشنهادی: <code dir="ltr" className="rounded bg-muted px-1 py-0.5">{provider.webhookHint}</code>
        </p>

        {connectCode && (
          <div className="rounded-xl border border-primary/40 bg-primary/5 p-3.5 space-y-2">
            <div className="text-xs font-bold flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-emerald-500" /> کد یک‌بارمصرف اتصال (اعتبار: ۱۰ دقیقه)</div>
            <div className="flex items-center gap-2">
              <code dir="ltr" className="text-lg font-black tracking-widest">{connectCode.code}</code>
              <Button aria-label="کپی" size="icon" variant="ghost" className="h-7 w-7" onClick={() => { navigator.clipboard.writeText(connectCode.code).then(() => toast.success("کد کپی شد")); }}>
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>
            {connectCode.deepLink && (
              <a href={connectCode.deepLink} target="_blank" rel="noreferrer" className="text-xs text-primary underline break-all" dir="ltr">
                {connectCode.deepLink}
              </a>
            )}
            <p className="text-[11px] text-muted-foreground leading-5">
              در {provider.label} چت خصوصی ربات را باز کنید و این پیام را بفرستید:
              <code dir="ltr" className="mx-1 rounded bg-muted px-1 py-0.5">/start {connectCode.code}</code>
              یا روی لینک بالا بزنید. کد پس از یک بار مصرف باطل می‌شود.
            </p>
          </div>
        )}
      </div>

      {/* bound chats */}
      <div className="rounded-2xl border bg-card divide-y">
        <div className="p-3.5 text-sm font-black">چت‌های متصل ({faNum(bindings.length)})</div>
        {bindings.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">هنوز هیچ چتی متصل نشده است</div>
        ) : bindings.map((b) => (
          <div key={b.chatId} className="p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <div className="font-bold">{b.userName ?? "—"} <span className="text-[10px] text-muted-foreground">({b.userPhone ?? "—"})</span></div>
              <div className="text-[10px] text-muted-foreground mt-0.5" dir="ltr">chat {b.chatId} · {b.role}</div>
              <div className="text-[10px] text-muted-foreground">آخرین فعالیت: {b.lastSeenAt ? faDateTime(b.lastSeenAt) : "—"}</div>
            </div>
            <div className="flex items-center gap-2">
              {b.status === "ACTIVE"
                ? <Badge className="border bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 text-[10px]">فعال</Badge>
                : <Badge variant="outline" className="text-[10px]">قطع‌شده</Badge>}
              {b.status === "ACTIVE" && (
                <Button size="sm" variant="ghost" className="h-7 text-[11px] text-red-600 hover:text-red-700"
                  onClick={() => { if (confirm("اتصال این چت قطع شود؟")) act.mutate({ action: "unbind-chat", provider: provider.provider, chatId: b.chatId }); }}>
                  <Trash2 className="h-3 w-3" /> قطع
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatLine({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-xl bg-muted/50 px-2.5 py-2">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className={cn("font-bold mt-0.5 truncate", mono && "font-mono")} dir={mono ? "ltr" : undefined}>{value}</div>
    </div>
  );
}

// ───────────────────────── Tab 3: notification preferences ─────────────────────────

function PreferencesTab({ config }: { config: BotsConfig }) {
  const qc = useQueryClient();
  const pref = (provider: string, eventKey: string, fallback: boolean) =>
    config.preferences.find((p) => p.provider === provider && p.eventKey === eventKey)?.enabled ?? fallback;

  const toggle = useMutation({
    mutationFn: (body: { provider: string; eventKey: string; enabled: boolean }) => api.post("/api/admin/bots", { action: "set-preference", ...body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["bots-config"] }),
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground leading-6 rounded-2xl border bg-card p-3.5">
        برای هر رویداد مشخص کنید به «بله»، «تلگرام» یا هر دو ارسال شود. اعلان‌ها فقط به چت‌های متصلِ مدیران ارسال می‌شوند و هر رویداد فقط یک بار (بدون تکرار) پیام می‌دهد.
      </p>
      {CATEGORY_ORDER.map((cat) => {
        const events = config.eventCatalog.filter((e) => e.category === cat);
        if (!events.length) return null;
        return (
          <div key={cat} className="rounded-2xl border bg-card divide-y">
            <div className="p-3 text-sm font-black">{CATEGORY_LABELS[cat]}</div>
            {events.map((e) => (
              <div key={e.key} className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="font-bold">{e.label}</span>
                <div className="flex items-center gap-5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-muted-foreground">بله</span>
                    <Switch checked={pref("BALE", e.key, e.defaultEnabled)} disabled={toggle.isPending}
                      onCheckedChange={(v) => toggle.mutate({ provider: "BALE", eventKey: e.key, enabled: v })} />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-muted-foreground">تلگرام</span>
                    <Switch checked={pref("TELEGRAM", e.key, e.defaultEnabled)} disabled={toggle.isPending}
                      onCheckedChange={(v) => toggle.mutate({ provider: "TELEGRAM", eventKey: e.key, enabled: v })} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

// ───────────────────────── Tab 4: inbound messages ─────────────────────────

function InboundTab() {
  const [q, setQ] = useState("");
  const [provider, setProvider] = useState("ALL");
  const [page, setPage] = useState(1);

  const { data, isLoading } = useQuery({
    queryKey: ["bots-inbound", q, provider, page],
    queryFn: () => api.get<{ items: InboundRow[]; total: number; page: number; pageSize: number }>(
      `/api/admin/bots?view=inbound&q=${encodeURIComponent(q)}&provider=${provider}&page=${page}`
    ),
    refetchInterval: 20_000,
  });

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pr-9" placeholder="جستجو در متن، نام کاربری یا شناسه چت…" value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
        <select className="rounded-xl border bg-card text-xs px-2" value={provider} onChange={(e) => { setProvider(e.target.value); setPage(1); }} aria-label="پیام‌رسان">
          <option value="ALL">همه</option>
          <option value="BALE">بله</option>
          <option value="TELEGRAM">تلگرام</option>
        </select>
      </div>
      <div className="rounded-2xl border bg-card divide-y">
        {isLoading ? (
          <SkeletonList className="p-4" itemClassName="h-40 rounded-xl" />
        ) : (data?.items.length ?? 0) === 0 ? (
          <EmptyStateInline title="پیام دریافتی‌ای یافت نشد" />
        ) : data!.items.map((m) => (
          <div key={m.id} className="p-3.5 text-xs space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="text-[10px]">{m.provider === "BALE" ? "بله" : "تلگرام"}</Badge>
              <Badge variant="outline" className="text-[10px]">{m.kind === "CALLBACK" ? "دکمه" : m.kind === "MESSAGE" ? "پیام" : "سایر"}</Badge>
              {m.fromUsername && <span className="text-[10px] text-muted-foreground" dir="ltr">@{m.fromUsername}</span>}
              <span className="text-[10px] text-muted-foreground" dir="ltr">chat {m.chatId ?? "—"}</span>
              {m.processError
                ? <Badge className="border bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/30 text-[10px]">خطا</Badge>
                : m.processedAt
                  ? <Badge className="border bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 text-[10px]">پردازش‌شده</Badge>
                  : <Badge className="border bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30 text-[10px]">در صف پردازش</Badge>}
              <span className="text-[10px] text-muted-foreground mr-auto shrink-0">{faDateTime(m.createdAt)}</span>
            </div>
            {m.text && <div className="rounded-lg bg-muted/50 px-2.5 py-1.5 mt-1 break-words">{m.text}</div>}
            {m.processError && <div className="text-[10px] text-red-600 dark:text-red-400 break-words">خطای پردازش: {m.processError}</div>}
          </div>
        ))}
      </div>
      <Pager page={page} setPage={setPage} total={data?.total ?? 0} pageSize={data?.pageSize ?? 50} />
    </div>
  );
}

// ───────────────────────── Tab 5: outbound history ─────────────────────────

function HistoryTab() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [provider, setProvider] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [page, setPage] = useState(1);

  const { data, isLoading } = useQuery({
    queryKey: ["bots-outbox", q, provider, status, page],
    queryFn: () => api.get<{ items: OutboxRow[]; total: number; page: number; pageSize: number }>(
      `/api/admin/bots?view=outbox&q=${encodeURIComponent(q)}&provider=${provider}&status=${status}&page=${page}`
    ),
    refetchInterval: 15_000,
  });

  const retry = useMutation({
    mutationFn: (id: string) => api.post("/api/admin/bots", { action: "retry-outbox", id }),
    onSuccess: () => { toast.success("برای ارسال مجدد در صف قرار گرفت"); qc.invalidateQueries({ queryKey: ["bots-outbox"] }); },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pr-9" placeholder="جستجو در متن پیام، خطا یا چت…" value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
        <select className="rounded-xl border bg-card text-xs px-2" value={provider} onChange={(e) => { setProvider(e.target.value); setPage(1); }} aria-label="پیام‌رسان">
          <option value="ALL">همه</option>
          <option value="BALE">بله</option>
          <option value="TELEGRAM">تلگرام</option>
        </select>
        <select className="rounded-xl border bg-card text-xs px-2" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="وضعیت">
          <option value="ALL">همه وضعیت‌ها</option>
          {Object.entries(OUTBOX_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </div>
      <div className="rounded-2xl border bg-card divide-y">
        {isLoading ? (
          <SkeletonList className="p-4" itemClassName="h-40 rounded-xl" />
        ) : (data?.items.length ?? 0) === 0 ? (
          <EmptyStateInline title="سابقه‌ای یافت نشد" />
        ) : data!.items.map((m) => {
          const st = OUTBOX_STATUS[m.status] ?? { label: m.status, cls: "" };
          return (
            <div key={m.id} className="p-3.5 text-xs space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="text-[10px]">{m.provider === "BALE" ? "بله" : "تلگرام"}</Badge>
                <Badge className={cn("border text-[10px]", st.cls)}>{st.label}</Badge>
                <span className="font-bold">{EVENT_LABELS[m.eventKey] ?? m.eventKey}</span>
                <span className="text-[10px] text-muted-foreground" dir="ltr">chat {m.chatId ?? "—"}</span>
                {m.attempts > 0 && <span className="text-[10px] text-muted-foreground">تلاش: {faNum(m.attempts)}/{faNum(m.maxAttempts)}</span>}
                <span className="text-[10px] text-muted-foreground mr-auto shrink-0">
                  {m.sentAt ? `ارسال: ${faDateTime(m.sentAt)}` : `ثبت: ${faDateTime(m.createdAt)}`}
                </span>
              </div>
              {m.preview && <div className="rounded-lg bg-muted/50 px-2.5 py-1.5 break-words line-clamp-2">{m.preview}</div>}
              {m.lastError && <div className="text-[10px] text-red-600 dark:text-red-400 break-words">علت خطا: {m.lastError}</div>}
              {(m.status === "FAILED" || (m.status === "PENDING" && m.attempts > 0)) && (
                <Button size="sm" variant="ghost" className="h-7 text-[11px]" disabled={retry.isPending} onClick={() => retry.mutate(m.id)}>
                  <Repeat className="h-3 w-3" /> تلاش مجدد
                </Button>
              )}
            </div>
          );
        })}
      </div>
      <Pager page={page} setPage={setPage} total={data?.total ?? 0} pageSize={data?.pageSize ?? 50} />
    </div>
  );
}

function Pager({ page, setPage, total, pageSize }: { page: number; setPage: (p: number) => void; total: number; pageSize: number }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
      <span>مجموع: {faNum(total)}</span>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" className="h-7" disabled={page <= 1} onClick={() => setPage(page - 1)}>قبلی</Button>
        <span>صفحه {faNum(page)} از {faNum(pages)}</span>
        <Button size="sm" variant="outline" className="h-7" disabled={page >= pages} onClick={() => setPage(page + 1)}>بعدی</Button>
      </div>
    </div>
  );
}
