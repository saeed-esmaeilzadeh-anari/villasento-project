"use client";

/**
 * مدیریت پشتیبانی آنلاین — بخش جدید در پنل مدیریت ویلاسنتو (نه پنل موازی).
 * داشبورد آمار واقعی + لیست گفتگوها با فیلتر/جست‌وجو + محیط پاسخگویی لحظه‌ای
 * + تخصیص کارشناس + تغییر وضعیت + بستن گفتگو.
 * دسترسی: ADMIN/SUPER_ADMIN همه؛ AGENT فقط گفتگوهای خودش و پُل جدیدها.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/store";
import { toast } from "sonner";
import { faNum, faDateTime } from "@/lib/fa";
import { cn } from "@/lib/utils";
import { StatCard, EmptyState } from "@/components/site/misc";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Headset, MessagesSquare, Users, Clock3, Eye, CircleDot, Search, ChevronLeft,
  UserCheck, Lock, ExternalLink, Send, Loader2, RefreshCw, CheckCheck, XCircle, AlertTriangle, CheckCircle2,
} from "lucide-react";

type SupportHealthT = {
  ok: boolean;
  schemaReady: boolean | null;
  databaseReachable?: boolean;
  message?: string;
  code?: string;
  currentUser: { role: string; isSupportAgent: boolean };
  supportAgentsCount?: number;
  conversationsCount?: number;
  messagesCount?: number;
  onlineAgentsCount?: number;
  currentAgent?: { online: boolean; status: string } | null;
  checkedAt: string;
};

type StatsT = {
  scope: string;
  total: number;
  byStatus: Record<string, number>;
  newCount: number;
  openCount: number;
  inProgressCount: number;
  waitingUserCount: number;
  waitingSupportCount: number;
  resolvedCount: number;
  closedCount: number;
  unreadTotal: number;
  answeredCount: number;
  avgFirstResponseSec: number | null;
  agents: { id: string; name: string | null; avatarUrl: string | null; status: string; online: boolean }[];
  visitorsOnline: number;
};

type ConvT = {
  id: string;
  subject: string;
  category: string;
  categoryLabel: string;
  status: string;
  statusLabel: string;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  contextTitle: string | null;
  contextUrl: string | null;
  context: Record<string, unknown> | null;
  unreadForAgent: number;
  lastMessageAt: string;
  createdAt: string;
  guestName: string | null;
  guestPhone: string | null;
  user: { id: string; fullName: string | null; phone: string; avatarUrl: string | null } | null;
  assignedAgent: { id: string; fullName: string | null; avatarUrl: string | null } | null;
  lastMessage: { content: string; senderType: string; messageType: string; createdAt: string } | null;
};

type MsgT = {
  id: string;
  senderType: string;
  messageType: string;
  content: string;
  fileName: string | null;
  fileMime: string | null;
  fileSize: number | null;
  createdAt: string;
  readAt: string | null;
  deliveredAt: string | null;
};

const STATUS_OPTIONS = [
  { key: "", label: "همه (باز)" },
  { key: "NEW", label: "جدید" },
  { key: "OPEN", label: "در انتظار رسیدگی" },
  { key: "IN_PROGRESS", label: "در حال رسیدگی" },
  { key: "WAITING_FOR_SUPPORT", label: "در انتظار پشتیبانی" },
  { key: "WAITING_FOR_USER", label: "در انتظار کاربر" },
  { key: "RESOLVED", label: "پاسخ داده شده" },
  { key: "CLOSED", label: "بسته شده" },
];

const AGENT_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  AVAILABLE: { label: "آنلاین", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  BUSY: { label: "مشغول", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  OFFLINE: { label: "آفلاین", cls: "bg-stone-100 text-stone-600 border-stone-200" },
};

export function SupportSection() {
  const { me } = useAuth();
  const canManageKnowledge = !!me && ["ADMIN", "SUPER_ADMIN"].includes(me.role);
  const [tab, setTab] = useState<"dashboard" | "conversations">("dashboard");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [autoOpenId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const c = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("c");
    return c;
  });

  useEffect(() => {
    if (autoOpenId) { setSelectedId(autoOpenId); setTab("conversations"); }
  }, [autoOpenId]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setTab("dashboard")}
          className={cn("rounded-xl px-4 py-2 text-xs font-black transition-colors", tab === "dashboard" ? "bg-primary text-primary-foreground" : "border bg-card hover:bg-muted")}
        >
          داشبورد پشتیبانی
        </button>
        <button
          onClick={() => setTab("conversations")}
          className={cn("rounded-xl px-4 py-2 text-xs font-black transition-colors", tab === "conversations" ? "bg-primary text-primary-foreground" : "border bg-card hover:bg-muted")}
        >
          گفتگوها
        </button>
        {canManageKnowledge && (
          <a href="/#/admin/cms" className="rounded-xl border bg-card px-4 py-2 text-xs font-black hover:bg-muted">
            پایگاه دانش و سؤالات متداول
          </a>
        )}
      </div>

      {tab === "dashboard" ? (
        <SupportDashboard onOpen={(id) => { setSelectedId(id); setTab("conversations"); }} />
      ) : (
        <ConversationsManager selectedId={selectedId} onSelect={setSelectedId} />
      )}
    </div>
  );
}

// ───────────────── dashboard ─────────────────

function SupportDashboard({ onOpen }: { onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const stats = useQuery({
    queryKey: ["support-admin-stats"],
    queryFn: () => api.get<StatsT>("/api/support/agent/stats"),
    refetchInterval: 15_000,
  });

  const health = useQuery({
    queryKey: ["support-agent-health"],
    queryFn: () => api.get<SupportHealthT>("/api/support/agent/health"),
    refetchInterval: 30_000,
  });

  const openNew = useQuery({
    queryKey: ["support-admin-convs", "NEW", 1],
    queryFn: () => api.get<{ items: ConvT[] }>("/api/support/agent/conversations?status=NEW&page=1"),
    refetchInterval: 20_000,
  });

  // live refresh when a visitor messages in
  useEffect(() => {
    const onEvt = (e: Event) => {
      const ev = (e as CustomEvent).detail as { name: string };
      if (ev.name === "message" || ev.name === "conversation" || ev.name === "notification") {
        qc.invalidateQueries({ queryKey: ["support-admin-stats"] });
        qc.invalidateQueries({ queryKey: ["support-admin-convs"] });
      }
    };
    window.addEventListener("vs-support-event", onEvt);
    return () => window.removeEventListener("vs-support-event", onEvt);
  }, [qc]);

  const s = stats.data;
  if (stats.isLoading) return <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{[1, 2, 3, 4, 5, 6, 7, 8].map((i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}</div>;

  const avg = s?.avgFirstResponseSec != null
    ? s.avgFirstResponseSec < 60 ? `${faNum(s.avgFirstResponseSec)} ثانیه` : `${faNum(Math.round(s.avgFirstResponseSec / 60))} دقیقه`
    : "بدون داده کافی";

  return (
    <div className="space-y-5">
      {health.data && health.data.schemaReady === false ? (
        <div role="alert" className="rounded-2xl border border-red-300 bg-red-50 p-4 text-red-900">
          <div className="flex items-center gap-2 font-black text-sm">
            <AlertTriangle className="h-4 w-4 shrink-0" /> دیتابیس پشتیبانی روی این سرور آماده نیست
          </div>
          <p className="mt-2 text-xs leading-6">{health.data.message}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code dir="ltr" className="rounded-lg bg-white/80 px-2 py-1 text-xs">npm run db:push</code>
            <button onClick={() => { void health.refetch(); }} className="inline-flex items-center gap-1 rounded-lg border border-red-300 px-2.5 py-1.5 text-xs font-bold hover:bg-white">
              <RefreshCw className="h-3.5 w-3.5" /> بررسی دوباره
            </button>
          </div>
        </div>
      ) : health.data && health.data.schemaReady === null ? (
        <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-900">
          <div className="flex items-center gap-2 font-black text-sm">
            <AlertTriangle className="h-4 w-4 shrink-0" /> ارتباط با دیتابیس یا بررسی سلامت برقرار نیست
          </div>
          <p className="mt-1 text-xs leading-6">{health.data.message}</p>
          <button onClick={() => { void health.refetch(); }} className="mt-2 inline-flex items-center gap-1 rounded-lg border border-amber-300 px-2.5 py-1.5 text-xs font-bold hover:bg-white">
            <RefreshCw className="h-3.5 w-3.5" /> بررسی دوباره
          </button>
        </div>
      ) : health.isError ? (
        <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-900">
          <div className="flex items-center gap-2 font-black text-sm">
            <AlertTriangle className="h-4 w-4 shrink-0" /> بررسی سلامت پشتیبانی ناموفق بود
          </div>
          <p className="mt-1 text-xs leading-6">اتصال به مسیر عیب‌یابی برقرار نشد. نشست کاربر و وضعیت اجرای API را بررسی کنید.</p>
        </div>
      ) : health.data?.schemaReady ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
          <div className="flex items-center gap-2 text-xs font-bold">
            <CheckCircle2 className="h-4 w-4" />
            دیتابیس پشتیبانی آماده است · نقش فعلی: {health.data.currentUser.role}
            {health.data.currentAgent?.online ? " · حضور شما ثبت شده و آنلاین هستید" : " · حضور شما هنوز آنلاین ثبت نشده است"}
          </div>
          <span className="text-[10px]">کارشناس آنلاین: {faNum(health.data.onlineAgentsCount ?? 0)} · گفتگوها: {faNum(health.data.conversationsCount ?? 0)}</span>
        </div>
      ) : null}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard title="کل گفتگوها" value={s?.total ?? 0} icon={<MessagesSquare className="h-5 w-5" />} tone="primary" />
        <StatCard title="جدید" value={s?.newCount ?? 0} icon={<CircleDot className="h-5 w-5" />} tone="warning" hint="نیازمند رسیدگی" />
        <StatCard title="در حال رسیدگی" value={s?.inProgressCount ?? 0} icon={<Clock3 className="h-5 w-5" />} />
        <StatCard title="در انتظار پشتیبانی" value={s?.waitingSupportCount ?? 0} icon={<Clock3 className="h-5 w-5" />} tone="warning" />
        <StatCard title="در انتظار کاربر" value={s?.waitingUserCount ?? 0} icon={<Users className="h-5 w-5" />} />
        <StatCard title="پاسخ داده شده" value={s?.resolvedCount ?? 0} icon={<CheckCheck className="h-5 w-5" />} />
        <StatCard title="بسته شده" value={s?.closedCount ?? 0} icon={<XCircle className="h-5 w-5" />} />
        <StatCard title="پیام خوانده‌نشده" value={s?.unreadTotal ?? 0} icon={<MessagesSquare className="h-5 w-5" />} tone="danger" />
        <StatCard title="میانگین اولین پاسخ" value={avg} icon={<Clock3 className="h-5 w-5" />} hint={s?.answeredCount ? `${faNum(s.answeredCount)} گفتگوی پاسخ‌داده` : ""} />
        <StatCard title="بازدیدکنندگان آنلاین" value={s?.visitorsOnline ?? 0} icon={<Eye className="h-5 w-5" />} hint="متصل به پیام‌رسان" />
        <StatCard title="کارشناسان آنلاین" value={(s?.agents ?? []).filter((a) => a.online).length} icon={<Headset className="h-5 w-5" />} tone="primary" />
      </div>

      {/* agents presence */}
      <div className="rounded-2xl border bg-card p-4">
        <h3 className="font-black text-sm mb-3">وضعیت کارشناسان (واقعی)</h3>
        {(s?.agents ?? []).length === 0 ? (
          <p className="text-xs text-muted-foreground">هنوز هیچ کارشناسی متصل نشده است. با ورود به سایت، وضعیت آنلاین از همین بخش قابل مدیریت است.</p>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {(s?.agents ?? []).map((a) => {
              const st = AGENT_STATUS_LABELS[a.status] ?? AGENT_STATUS_LABELS.OFFLINE;
              return (
                <div key={a.id} className="flex items-center justify-between gap-2 rounded-xl border bg-background px-3 py-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-black overflow-hidden shrink-0">
                      {a.avatarUrl ? <img src={a.avatarUrl} alt="" className="h-full w-full object-cover" /> : (a.name?.[0] ?? "؟")}
                    </span>
                    <span className="text-xs font-bold truncate">{a.name ?? "کارشناس"}</span>
                  </div>
                  <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-black shrink-0", st.cls)}>{st.label}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* new conversations needing action */}
      <div className="rounded-2xl border bg-card p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-black text-sm">گفتگوهای جدید</h3>
          <button className="text-xs text-primary hover:underline" onClick={() => onOpen(openNew.data?.items[0]?.id ?? "")}>ورود به محیط گفتگو</button>
        </div>
        {(openNew.data?.items ?? []).length === 0 ? (
          <p className="text-xs text-muted-foreground">گفتگوی جدیدی در انتظار نیست.</p>
        ) : (
          <div className="space-y-2">
            {(openNew.data?.items ?? []).slice(0, 5).map((c) => (
              <button key={c.id} onClick={() => onOpen(c.id)} className="w-full flex items-center justify-between gap-2 rounded-xl border bg-background px-3 py-2.5 text-right hover:border-primary/40 transition-colors">
                <div className="min-w-0">
                  <div className="text-xs font-bold">{c.user?.fullName ?? c.guestName ?? "مهمان"} — {c.categoryLabel}</div>
                  <div className="text-[11px] text-muted-foreground line-clamp-1 mt-0.5">{c.lastMessage?.content ?? ""}</div>
                </div>
                <ChevronLeft className="h-4 w-4 shrink-0 text-muted-foreground" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ───────────────── conversations ─────────────────

function ConversationsManager({ selectedId, onSelect }: { selectedId: string | null; onSelect: (id: string | null) => void }) {
  const [status, setStatus] = useState("");
  const [assign, setAssign] = useState<"all" | "mine" | "unassigned">("all");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);

  const list = useQuery({
    queryKey: ["support-admin-convs", status, assign, query, page],
    queryFn: () => api.get<{ items: ConvT[]; total: number; totalPages: number; adminScope: boolean }>(`/api/support/agent/conversations?status=${status}&assign=${assign}&q=${encodeURIComponent(query)}&page=${page}`),
    refetchInterval: 12_000,
  });

  const selected = useMemo(() => list.data?.items.find((c) => c.id === selectedId) ?? null, [list.data, selectedId]);

  return (
    <div className="grid lg:grid-cols-2 gap-4 items-start">
      <div className="space-y-3">
        <div className="rounded-2xl border bg-card p-3 space-y-2.5">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { setQuery(q); setPage(1); } }}
                placeholder="جست‌وجو: نام، موبایل، شناسه آگهی…"
                className="w-full rounded-xl border bg-background pr-8 pl-2 py-2 text-xs outline-none focus:ring-2 focus:ring-ring/40"
              />
            </div>
            <button onClick={() => { setQuery(q); setPage(1); }} className="rounded-xl bg-primary text-primary-foreground px-3 text-xs font-black">جست‌وجو</button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="rounded-xl border bg-background px-2 py-2 text-[11px]">
              {STATUS_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
            <select value={assign} onChange={(e) => { setAssign(e.target.value as typeof assign); setPage(1); }} className="rounded-xl border bg-background px-2 py-2 text-[11px]">
              <option value="all">همه گفتگوها</option>
              <option value="mine">گفتگوهای من</option>
              <option value="unassigned">بدون کارشناس</option>
            </select>
          </div>
        </div>

        {list.isLoading ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon={<MessagesSquare className="h-8 w-8" />} title="گفتگویی یافت نشد" />
        ) : (
          <>
            <div className="space-y-2">
              {list.data!.items.map((c) => (
                <button
                  key={c.id}
                  onClick={() => onSelect(c.id)}
                  className={cn(
                    "w-full rounded-xl border bg-card p-3 text-right hover:border-primary/50 transition-colors",
                    selectedId === c.id && "border-primary bg-primary/5",
                    c.unreadForAgent > 0 && "ring-1 ring-primary/30"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-black truncate">
                          {c.user?.fullName ?? c.guestName ?? "مهمان"}
                          {c.user && <span className="text-muted-foreground font-normal"> ({faNum(c.user.phone)})</span>}
                          {c.guestPhone && <span className="text-muted-foreground font-normal"> ({faNum(c.guestPhone)})</span>}
                        </span>
                        {c.unreadForAgent > 0 && <span className="min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-black flex items-center justify-center shrink-0">{faNum(c.unreadForAgent)}</span>}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground line-clamp-1">{c.subject || c.categoryLabel}</div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground line-clamp-1">
                        {c.lastMessage ? `${c.lastMessage.senderType === "AGENT" ? "پاسخ شما: " : ""}${c.lastMessage.messageType === "FILE" ? "فایل پیوست" : c.lastMessage.content}` : "بدون پیام"}
                      </div>
                    </div>
                    <div className="shrink-0 flex flex-col items-end gap-1">
                      <span className="text-[10px] text-muted-foreground">{faDateTime(c.lastMessageAt)}</span>
                      <span className={cn("rounded-full border px-1.5 py-0.5 text-[10px] font-bold", c.status === "CLOSED" ? "bg-muted text-muted-foreground" : "bg-emerald-50 text-emerald-700 border-emerald-200")}>{c.statusLabel}</span>
                      {c.assignedAgent && <span className="text-[10px] text-muted-foreground flex items-center gap-0.5"><UserCheck className="h-3 w-3" /> {c.assignedAgent.fullName ?? "کارشناس"}</span>}
                    </div>
                  </div>
                </button>
              ))}
            </div>
            {(list.data?.totalPages ?? 1) > 1 && (
              <div className="flex items-center justify-center gap-2">
                <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg border px-3 py-1.5 text-xs disabled:opacity-40">قبلی</button>
                <span className="text-xs text-muted-foreground">صفحه {faNum(page)} از {faNum(list.data!.totalPages)}</span>
                <button disabled={page >= list.data!.totalPages} onClick={() => setPage((p) => p + 1)} className="rounded-lg border px-3 py-1.5 text-xs disabled:opacity-40">بعدی</button>
              </div>
            )}
          </>
        )}
      </div>

      {selected ? (
        <AgentThreadPanel conversation={selected} onChanged={() => list.refetch()} />
      ) : (
        <div className="rounded-2xl border border-dashed p-8 text-center text-xs text-muted-foreground">
          یک گفتگو را از لیست انتخاب کنید تا محیط پاسخگویی باز شود.
        </div>
      )}
    </div>
  );
}

// ───────────────── agent reply panel ─────────────────

function AgentThreadPanel({ conversation, onChanged }: { conversation: ConvT; onChanged: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [typingUser, setTypingUser] = useState(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  void typingTimer;

  const thread = useQuery({
    queryKey: ["support-admin-thread", conversation.id],
    queryFn: () => api.get<{ messages: MsgT[]; hasMore: boolean }>(`/api/support/messages?conversationId=${encodeURIComponent(conversation.id)}`),
    refetchInterval: 10_000,
  });

  // Mark the conversation read as soon as its thread has actually loaded.
  // Previously this only happened after an incoming SSE message, so opening an
  // already-unread conversation left its badge visible indefinitely.
  const markConversationRead = useMutation({
    mutationFn: () => api.post("/api/support/read", { conversationId: conversation.id }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["support-admin-convs"] }),
        qc.invalidateQueries({ queryKey: ["support-admin-stats"] }),
      ]);
      onChanged();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  useEffect(() => {
    if (thread.isSuccess && document.visibilityState === "visible") {
      markConversationRead.mutate();
    }
  }, [conversation.id, thread.isSuccess, markConversationRead.mutate]);

  const agents = useQuery({
    queryKey: ["support-admin-agents"],
    queryFn: () => api.get<{ items: { id: string; fullName: string | null; phone: string; role: string; online: boolean }[] }>("/api/support/agent/agents"),
  });

  const act = useMutation({
    mutationFn: (p: { action: string; agentUserId?: string | null; status?: string }) =>
      api.patch("/api/support/agent/conversations", { conversationId: conversation.id, ...p }),
    onSuccess: () => {
      toast.success("انجام شد");
      qc.invalidateQueries({ queryKey: ["support-admin-convs"] });
      qc.invalidateQueries({ queryKey: ["support-admin-thread", conversation.id] });
      onChanged();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const send = useMutation({
    mutationFn: () => api.post("/api/support/messages", { conversationId: conversation.id, text, messageType: "TEXT" }),
    onSuccess: () => {
      setText("");
      qc.invalidateQueries({ queryKey: ["support-admin-thread", conversation.id] });
      qc.invalidateQueries({ queryKey: ["support-admin-convs"] });
      onChanged();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  // live updates via the site-wide SSE relay
  useEffect(() => {
    const onEvt = (e: Event) => {
      const ev = (e as CustomEvent).detail as { name: string; data: Record<string, unknown> };
      if (ev.name === "message") {
        const msg = ev.data as unknown as { conversationId: string };
        if (msg.conversationId === conversation.id) {
          qc.invalidateQueries({ queryKey: ["support-admin-thread", conversation.id] });
          qc.invalidateQueries({ queryKey: ["support-admin-convs"] });
          if (document.visibilityState === "visible") markConversationRead.mutate();
        }
      } else if (ev.name === "typing") {
        const d = ev.data as { conversationId: string; senderType: string; isTyping: boolean };
        if (d.conversationId === conversation.id && d.senderType === "USER") {
          setTypingUser(d.isTyping);
          if (d.isTyping && typingTimer.current) clearTimeout(typingTimer.current);
          if (d.isTyping) typingTimer.current = setTimeout(() => setTypingUser(false), 5000);
        }
      } else if (ev.name === "conversation") {
        const c = ev.data as unknown as { id: string };
        if (c.id === conversation.id) onChanged();
      }
    };
    window.addEventListener("vs-support-event", onEvt);
    return () => window.removeEventListener("vs-support-event", onEvt);
  }, [conversation.id, onChanged, qc, markConversationRead.mutate]);

  const ctx = conversation.context as { title?: string; url?: string; step?: string; note?: string; id?: string } | null;
  const closed = conversation.status === "CLOSED";

  return (
    <div className="rounded-2xl border bg-card flex flex-col lg:sticky lg:top-4 max-h-[calc(100dvh-8rem)]">
      {/* header */}
      <div className="border-b px-3 py-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-black truncate">
              {conversation.user?.fullName ?? conversation.guestName ?? "مهمان"}
              {conversation.user && <span className="text-muted-foreground font-normal"> — {faNum(conversation.user.phone)}</span>}
              {conversation.guestPhone && <span className="text-muted-foreground font-normal"> — {faNum(conversation.guestPhone)}</span>}
            </div>
            <div className="text-[10px] text-muted-foreground">{conversation.categoryLabel} · {conversation.statusLabel}</div>
          </div>
          <button onClick={() => act.mutate({ action: "status", status: closed ? "OPEN" : "CLOSED" })} className="rounded-lg border px-2.5 py-1.5 text-[11px] font-bold hover:bg-muted shrink-0">
            {closed ? "بازکردن گفتگو" : "بستن گفتگو"}
          </button>
        </div>

        {/* context of property/stay/listing flow */}
        {(conversation.relatedEntityType || ctx?.title) && (
          <div className="rounded-xl bg-muted/60 px-3 py-2">
            <div className="text-[10px] text-muted-foreground">صفحه مبدا گفتگو:</div>
            <div className="mt-0.5 text-xs font-bold line-clamp-1">{ctx?.title ?? conversation.contextTitle ?? conversation.categoryLabel}</div>
            {ctx?.step && <div className="text-[10px] text-muted-foreground mt-0.5">مرحله: {ctx.step}</div>}
            {ctx?.note && <div className="text-[10px] text-muted-foreground mt-0.5">توضیح کاربر: {ctx.note}</div>}
            {(conversation.relatedEntityId || ctx?.id) && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px]">
                <span className="font-mono text-muted-foreground" dir="ltr">ID: {conversation.relatedEntityId ?? ctx?.id}</span>
                {ctx?.url && <a href={ctx.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-bold text-primary hover:underline">مشاهده صفحه <ExternalLink className="h-3 w-3" /></a>}
              </div>
            )}
          </div>
        )}

        {/* assign + status actions */}
        <div className="flex flex-wrap gap-2">
          <div className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-muted-foreground" />
            <select
              value={conversation.assignedAgent?.id ?? ""}
              onChange={(e) => act.mutate({ action: "assign", agentUserId: e.target.value || null })}
              className="rounded-lg border bg-background px-2 py-1.5 text-[11px]"
              aria-label="تخصیص کارشناس"
            >
              <option value="">بدون کارشناس</option>
              {(agents.data?.items ?? []).map((a) => (
                <option key={a.id} value={a.id}>{a.fullName ?? a.phone}{a.online ? " (آنلاین)" : ""}</option>
              ))}
            </select>
          </div>
          <select
            value={conversation.status}
            onChange={(e) => act.mutate({ action: "status", status: e.target.value })}
            className="rounded-lg border bg-background px-2 py-1.5 text-[11px]"
            aria-label="تغییر وضعیت"
          >
            {STATUS_OPTIONS.filter((o) => o.key).map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          <button onClick={() => qc.invalidateQueries({ queryKey: ["support-admin-thread", conversation.id] })} className="rounded-lg border p-1.5 hover:bg-muted" aria-label="بازخوانی">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* messages */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2">
        {thread.isLoading ? (
          <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-12 rounded-xl" />)}</div>
        ) : (thread.data?.messages ?? []).length === 0 ? (
          <p className="text-center text-xs text-muted-foreground py-6">هنوز پیامی رد و بدل نشده است.</p>
        ) : (
          thread.data!.messages.map((m) => (
            <div key={m.id} className={cn("flex flex-col", m.senderType === "AGENT" ? "items-end" : "items-start")}>
              <div className={cn(
                "max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-5",
                m.senderType === "AGENT" ? "bg-primary text-primary-foreground rounded-tl-sm" : "bg-muted rounded-tr-sm"
              )}>
                {m.messageType === "FILE" ? (
                  <a href={`/api/support/file/${m.id}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 underline underline-offset-2">
                    فایل: {m.fileName}
                  </a>
                ) : (
                  <span className="whitespace-pre-wrap break-words">{m.content}</span>
                )}
                <span className={cn("mt-0.5 block text-[9px]", m.senderType === "AGENT" ? "text-primary-foreground/70" : "text-muted-foreground")}>
                  {faDateTime(m.createdAt)}
                </span>
              </div>
            </div>
          ))
        )}
        {typingUser && <div className="text-[11px] text-muted-foreground animate-pulse">کاربر در حال نوشتن…</div>}
      </div>

      {/* composer */}
      <div className="border-t p-2.5">
        {closed ? (
          <p className="rounded-lg bg-muted px-3 py-2 text-center text-[11px] text-muted-foreground">گفتگو بسته است؛ برای پاسخ، ابتدا وضعیت را بازکنید.</p>
        ) : (
          <div className="flex items-end gap-1.5">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (text.trim()) send.mutate(); } }}
              rows={2}
              maxLength={2000}
              placeholder="پاسخ کارشناس…"
              className="flex-1 resize-none rounded-xl border bg-background px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-ring/40"
            />
            <button
              onClick={() => send.mutate()}
              disabled={send.isPending || !text.trim()}
              className="rounded-xl bg-primary text-primary-foreground p-2.5 disabled:opacity-40"
              aria-label="ارسال پاسخ"
            >
              {send.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5 -scale-x-100" />}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
