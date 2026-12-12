"use client";

/**
 * سیستم پشتیبانی ویلاسنتو — پنجره شناور پیام‌رسان (Real-Time)
 * - تب‌ها: خانه | پیام‌رسان من | راهنمای ویلاسنتو
 * - وضعیت آنلاین کارشناسان از Backend واقعی (SSE + SupportAgent)
 * - گفتگوهای ذخیره‌شده در دیتابیس، ادامه‌پذیر پس از بستن مرورگر
 * - Context آگهی/اقامتگاه/ثبت آگهی از صفحه مبدا (بدون پیام جعلی)
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { toast } from "sonner";
import { faNum } from "@/lib/fa";
import { cn } from "@/lib/utils";
import { useSupportStream, type SupportStreamEvent } from "./useSupportStream";
import { getSupportContext, contextFromLocation, type SupportPageContext } from "@/lib/support-context";
import {
  MessageCircleMore, X, Send, Paperclip, Home, MessagesSquare, BookOpenText,
  Check, CheckCheck, Clock3, AlertTriangle, Search, Headset, Loader2,
  RotateCcw, FileText, Plus, ChevronLeft, ExternalLink, Users, Circle,
} from "lucide-react";

// ───────────────────────── types ─────────────────────────

type AgentT = { id: string; name: string | null; avatarUrl: string | null; status: "AVAILABLE" | "BUSY" | "OFFLINE"; online: boolean };

type MessageT = {
  id: string;
  conversationId: string;
  senderType: "USER" | "AGENT" | "SYSTEM";
  messageType: "TEXT" | "FILE";
  content: string;
  fileUrl: string | null;
  fileName: string | null;
  fileSize: number | null;
  fileMime: string | null;
  status: string;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
  senderName?: string | null;
};

type ConversationT = {
  id: string;
  subject: string;
  category: string;
  categoryLabel: string;
  status: string;
  statusLabel: string;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  context: Record<string, unknown> | null;
  contextTitle: string | null;
  contextUrl: string | null;
  unreadForUser: number;
  unreadForAgent: number;
  lastMessageAt: string;
  createdAt: string;
  guestName: string | null;
  guestPhone: string | null;
  lastMessage: { content: string; senderType: string; messageType: string; createdAt: string } | null;
};

type IdentityT =
  | { kind: "user"; id: string; fullName: string | null; avatarUrl: string | null; role: string }
  | { kind: "guest" };

type GuideT = {
  faqs: { id: string; question: string; answer: string; category: string }[];
  categories: { id: string; name: string; slug: string }[];
  articles: { id: string; title: string; slug: string; excerpt: string; coverUrl: string | null; categoryId: string | null; publishedAt: string }[];
};

const CATEGORY_OPTIONS = [
  { key: "LISTING_CREATE", label: "مشکل ثبت آگهی ملک" },
  { key: "STAY_CREATE", label: "مشکل ثبت اقامتگاه" },
  { key: "LISTING_FOLLOWUP", label: "پیگیری آگهی" },
  { key: "LISTING_EDIT", label: "مشکل ویرایش آگهی" },
  { key: "UPLOAD", label: "مشکل آپلود تصاویر یا ویدئو" },
  { key: "BUY_SELL", label: "سؤال درباره خرید و فروش ملک" },
  { key: "RENT", label: "سؤال درباره اجاره" },
  { key: "RESERVATION", label: "مشکل رزرو اقامتگاه" },
  { key: "ACCOUNT", label: "مشکلات حساب کاربری" },
  { key: "PAYMENT", label: "مشکلات مالی و پرداخت" },
  { key: "OTHER", label: "سایر موارد" },
];

const FAQ_CATEGORY_LABELS: Record<string, string> = {
  GENERAL: "سؤالات عمومی",
  LISTING: "ثبت و مدیریت آگهی",
  STAY: "اقامتگاه‌ها",
  BUY_SELL: "خرید و فروش",
  RENT: "رهن و اجاره",
  RESERVATION: "رزرو اقامتگاه",
  ACCOUNT: "حساب کاربری",
  PAYMENT: "مالی و پرداخت",
  RULES: "قوانین و مقررات",
};

const FILE_OK = "تصاویر JPG ، PNG ، WebP یا PDF — حداکثر ۱۰ مگابایت";

async function jget<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "same-origin" });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error ?? "خطای ارتباط با سرور");
  return data as T;
}

async function jpost<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error ?? "خطای ارتباط با سرور");
  return data as T;
}

/** XHR upload with real progress events. */
function uploadFile(file: File, onProgress: (pct: number) => void): Promise<{ fileRef: string; mime: string; size: number }> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("file", file, file.name);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/support/upload", true);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText) as { error?: string; fileRef?: string; mime?: string; size?: number };
        if (xhr.status >= 200 && xhr.status < 300 && data.fileRef) resolve({ fileRef: data.fileRef, mime: data.mime ?? "", size: data.size ?? 0 });
        else reject(new Error(data.error ?? "آپلود ناموفق بود"));
      } catch { reject(new Error("آپلود ناموفق بود")); }
    };
    xhr.onerror = () => reject(new Error("خطای شبکه هنگام آپلود"));
    xhr.send(form);
  });
}

function faTime(iso: string): string {
  try {
    return faNum(new Date(iso).toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit" }));
  } catch { return ""; }
}

function faShortDate(iso: string): string {
  try {
    return faNum(new Date(iso).toLocaleDateString("fa-IR", { month: "short", day: "numeric" }));
  } catch { return ""; }
}

function faSize(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${faNum(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${faNum(Math.round(bytes / 1024))} کیلوبایت`;
  return `${faNum((bytes / (1024 * 1024)).toFixed(1))} مگابایت`;
}

// ───────────────────────── root component ─────────────────────────

export function SupportWidget() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [tab, setTab] = useState<"home" | "chats" | "guide">("home");
  const [identity, setIdentity] = useState<IdentityT | null>(null);
  const [visitorAllowed, setVisitorAllowed] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [agents, setAgents] = useState<AgentT[]>([]);
  const [conversations, setConversations] = useState<ConversationT[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [guide, setGuide] = useState<GuideT | null>(null);
  const [notified, setNotified] = useState(false);
  const [systemError, setSystemError] = useState<string | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [hasOpenConversation, setHasOpenConversation] = useState(false);

  const isAgentUser = identity?.kind === "user" && ["ADMIN", "SUPER_ADMIN", "AGENT"].includes(identity.role);
  const shouldMonitorPresence = open || hasOpenConversation || unreadCount > 0 || isAgentUser;

  useEffect(() => { setMounted(true); }, []);

  const refreshBootstrap = useCallback(async () => {
    try {
      const b = await jget<{ identity: IdentityT; unreadCount: number; openConversationId: string | null; agents: AgentT[] }>("/api/support/bootstrap");
      const canUseVisitorWidget =
        b.identity.kind === "guest" ||
        (b.identity.kind === "user" && ["CUSTOMER", "OWNER"].includes(b.identity.role));
      setIdentity(b.identity);
      setVisitorAllowed(canUseVisitorWidget);
      setUnreadCount(canUseVisitorWidget ? b.unreadCount : 0);
      setHasOpenConversation(canUseVisitorWidget && !!b.openConversationId);
      setAgents(b.agents ?? []);
      setBootstrapError(null);
      setSystemError(null);
      return b;
    } catch (error) {
      // Do not translate a failed production API/database request into "no
      // agent online". Keep a separate connection state for truthful feedback.
      const message = (error as Error).message || "اتصال به سامانه پشتیبانی برقرار نشد";
      setBootstrapError(message);
      setSystemError(message);
      return null;
    }
  }, []);

  const refreshPresence = useCallback(async () => {
    try {
      const result = await jget<{ agents: AgentT[] }>("/api/support/presence");
      setAgents(result.agents ?? []);
      setSystemError(bootstrapError);
      return result.agents ?? [];
    } catch (error) {
      setSystemError((error as Error).message || "دریافت وضعیت کارشناسان ناموفق بود");
      return null;
    }
  }, [bootstrapError]);

  const refreshConversations = useCallback(async () => {
    try {
      const d = await jget<{ items: ConversationT[] }>("/api/support/conversations");
      setConversations(d.items ?? []);
      return d.items ?? [];
    } catch { return []; }
  }, []);

  const ensureGuide = useCallback(async () => {
    if (guide) return;
    try { setGuide(await jget<GuideT>("/api/support/guide")); } catch { /* ignore */ }
  }, [guide]);

  useEffect(() => {
    // initial bootstrap — badge without opening the window
    refreshBootstrap().then((b) => {
      if (b && (b.unreadCount > 0 || b.openConversationId)) refreshConversations();
    });
  }, [refreshBootstrap, refreshConversations]);

  // Every visitor reads durable database presence; this is the fallback when
  // the hosting proxy/process does not share the in-memory SSE hub.
  // Avoid idle presence polling from every page visitor. Only poll while the
  // widget, an open chat, unread support activity, or an operator needs it.
  useEffect(() => {
    if (!shouldMonitorPresence) return;
    let active = true;
    let inFlight = false;
    let timer: number | undefined;
    let delay = 30_000;

    const schedule = (ms: number) => {
      if (!active) return;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => { void run(); }, ms);
    };
    const run = async () => {
      if (!active || inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      const result = await refreshPresence();
      inFlight = false;
      if (!active) return;
      delay = result === null ? Math.min(delay * 2, 180_000) : 30_000;
      schedule(delay);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (timer !== undefined) window.clearTimeout(timer);
        timer = undefined;
        void run();
      } else if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    };

    void run();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refreshPresence, shouldMonitorPresence]);

  // Persist a real database heartbeat for each authenticated support operator.
  useEffect(() => {
    if (!isAgentUser) return;
    let active = true;
    const beat = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const result = await jpost<{ ok: boolean; agents: AgentT[] }>("/api/support/presence", {});
        if (!result.ok) throw new Error("سرور حضور کارشناس را ثبت نکرد");
        if (active) {
          setAgents(result.agents ?? []);
          setSystemError(null);
        }
      } catch (error) {
        if (active) setSystemError((error as Error).message || "ثبت حضور کارشناس ناموفق بود");
      }
    };
    void beat();
    const timer = window.setInterval(beat, 30_000);
    document.addEventListener("visibilitychange", beat);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", beat);
    };
  }, [isAgentUser]);

  const openWindow = useCallback(() => {
    setOpen(true);
    ensureGuide();
    void refreshBootstrap();
    void refreshPresence();
    void refreshConversations();
    if (!notified && typeof Notification !== "undefined" && Notification.permission === "default") {
      Notification.requestPermission().then(() => setNotified(true)).catch(() => setNotified(true));
    }
  }, [ensureGuide, notified, refreshBootstrap, refreshConversations, refreshPresence]);

  // ───────── SSE wiring ─────────
  const activeIdRef = useRef<string | null>(null);
  useEffect(() => { activeIdRef.current = activeConversationId; }, [activeConversationId]);

  const onStreamEvent = useCallback((ev: SupportStreamEvent) => {
    // relay for other consumers (admin panel live updates)
    window.dispatchEvent(new CustomEvent("vs-support-event", { detail: ev }));
    if (ev.name === "presence") {
      const data = ev.data as { agents: AgentT[] };
      setAgents(data.agents ?? []);
      return;
    }
    if (ev.name === "message") {
      const msg = ev.data as unknown as MessageT;
      const mine = msg.senderType === "USER";
      if (!mine) {
        // incoming (agent reply or own echo from another tab) — refresh list
        refreshConversations();
        refreshBootstrap();
        if (activeIdRef.current === msg.conversationId && document.visibilityState === "visible") {
          jpost("/api/support/read", { conversationId: msg.conversationId }).catch(() => {});
        } else {
          setUnreadCount((u) => u + 1);
          toast("پیام جدید پشتیبانی", { description: msg.messageType === "FILE" ? `فایل: ${msg.fileName ?? ""}` : msg.content.slice(0, 80) });
          if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.visibilityState !== "visible") {
            try {
              new Notification("ویلاسنتو — پاسخ پشتیبانی", { body: msg.messageType === "FILE" ? "فایل جدید" : msg.content.slice(0, 120), tag: `vs-support-${msg.conversationId}` });
            } catch { /* ignore */ }
          }
        }
      } else {
        // echo of own message from another tab — refresh thread data via list
        refreshConversations();
      }
      return;
    }
    if (ev.name === "conversation") {
      const conv = ev.data as unknown as ConversationT;
      setConversations((list) => {
        const idx = list.findIndex((c) => c.id === conv.id);
        if (idx === -1) return [conv, ...list];
        const next = list.slice();
        next[idx] = conv;
        return next;
      });
      if (conv.status === "CLOSED") {
        setHasOpenConversation(false);
        void refreshBootstrap();
      } else {
        setHasOpenConversation(true);
      }
      if (conv.unreadForUser > 0) setUnreadCount((u) => Math.max(u, conv.unreadForUser));
      return;
    }
    if (ev.name === "read") {
      const d = ev.data as { conversationId: string; kind: string };
      if (d.kind === "READ" || d.kind === "READ_BATCH") {
        // my messages were read by the agent — refresh thread ticks via list refresh
        refreshConversations();
      }
      return;
    }
    if (ev.name === "notification") {
      const d = ev.data as { title?: string; body?: string };
      if (isAgentUser && d.title) toast(d.title, { description: d.body });
    }
  }, [isAgentUser, refreshBootstrap, refreshConversations]);

  const streamConnected = useSupportStream(onStreamEvent, useCallback(() => {
    // socket reconnected → re-sync anything missed while offline
    refreshBootstrap();
    refreshConversations();
    window.dispatchEvent(new CustomEvent("vs-support-reconnect"));
  }, [refreshBootstrap, refreshConversations]), shouldMonitorPresence);

  // status line — real presence states
  const statusLine = useMemo(() => {
    if (systemError) {
      return { text: "اتصال به سامانه پشتیبانی برقرار نشد؛ لطفاً کمی بعد تلاش کنید", tone: "error" as const, dot: "bg-red-500" };
    }
    const onlineAvailable = agents.filter((a) => a.online && a.status === "AVAILABLE");
    const onlineBusy = agents.filter((a) => a.online && a.status === "BUSY");
    if (onlineAvailable.length > 0) {
      return { text: "کارشناسان آنلاین هستند", tone: "online" as const, dot: "bg-emerald-400" };
    }
    if (onlineBusy.length > 0) {
      return { text: "کارشناسان آنلاین هستند اما مشغول پاسخگویی‌اند", tone: "busy" as const, dot: "bg-amber-400" };
    }
    if (conversations.some((c) => c.status !== "CLOSED" && c.unreadForUser === 0 && c.lastMessage)) {
      return { text: "پیام شما ثبت شد و در انتظار پاسخ است", tone: "waiting" as const, dot: "bg-sky-400" };
    }
    return { text: "در حال حاضر کارشناسی آنلاین نیست", tone: "offline" as const, dot: "bg-stone-400" };
  }, [agents, conversations, systemError]);

  const startOrOpenChat = useCallback(() => {
    setTab("chats");
    const openConv = conversations.find((c) => c.status !== "CLOSED");
    if (openConv) setActiveConversationId(openConv.id);
    else setActiveConversationId(null);
  }, [conversations]);

  const openThread = useCallback((id: string) => {
    setActiveConversationId(id);
    setTab("chats");
  }, []);

  const onConversationCreated = useCallback((conv: ConversationT) => {
    setConversations((l) => [conv, ...l.filter((c) => c.id !== conv.id)]);
    setActiveConversationId(conv.id);
    setHasOpenConversation(true);
  }, []);

  const onConversationClosedStateChange = useCallback(() => {
    refreshConversations();
    refreshBootstrap();
  }, [refreshBootstrap, refreshConversations]);

  // Do not display a customer-facing launcher until the server has confirmed
  // a guest/CUSTOMER/OWNER identity. Support operators keep their SSE heartbeat
  // and admin event bridge, but never receive the visitor chat UI.
  if (!mounted || !visitorAllowed) return null;

  // bottom nav
  const NAV_ITEMS = [
    { key: "home" as const, label: "خانه", icon: Home, badge: 0 },
    { key: "chats" as const, label: "پیام‌رسان من", icon: MessagesSquare, badge: unreadCount },
    { key: "guide" as const, label: "راهنمای ویلاسنتو", icon: BookOpenText, badge: 0 },
  ];
  return createPortal(
    <>
      {/* floating button */}
      {!open && (
        <button
          onClick={openWindow}
          aria-label="باز کردن پشتیبانی آنلاین ویلاسنتو"
          className={cn(
            "fixed z-[70] flex items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg",
            "bottom-[calc(1rem+env(safe-area-inset-bottom))] right-3 h-13 w-13 sm:h-14 sm:w-14",
            "hover:scale-105 hover:shadow-xl active:scale-95 transition-all duration-200",
            unreadCount > 0 && "ring-2 ring-primary/40"
          )}
          style={{ height: 56, width: 56 }}
        >
          <MessageCircleMore className="h-6 w-6" />
          {unreadCount > 0 && (
            <span className="absolute -top-1.5 -left-1.5 min-w-5 h-5 px-1 rounded-full bg-red-500 text-white text-[11px] font-black flex items-center justify-center shadow">
              {faNum(unreadCount > 99 ? "99+" : unreadCount)}
            </span>
          )}
          <span className={cn("absolute bottom-1 right-1 h-2 w-2 rounded-full ring-2 ring-background", statusLine.dot)} />
        </button>
      )}

      {/* support window */}
      {open && (
        <div
          dir="rtl"
          className={cn(
            "fixed z-[70] flex flex-col overflow-hidden rounded-2xl border bg-card shadow-2xl",
            "inset-x-2 bottom-[calc(0.5rem+env(safe-area-inset-bottom))] top-[4.5rem]",
            "sm:inset-x-auto sm:top-auto sm:right-4 sm:bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:w-[390px] sm:h-[min(600px,calc(100dvh-2rem))]",
            "animate-in fade-in slide-in-from-bottom-4 duration-200"
          )}
          role="dialog"
          aria-label="سیستم پشتیبانی ویلاسنتو"
        >
          {/* header */}
          <div className="bg-primary text-primary-foreground px-4 py-3 shrink-0">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
                  <Headset className="h-5 w-5" />
                </span>
                <div>
                  <div className="text-sm font-black leading-5">سیستم پشتیبانی ویلاسنتو</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-primary-foreground/85">
                    <span className={cn("h-2 w-2 rounded-full", statusLine.dot)} />
                    {statusLine.text}
                  </div>
                </div>
              </div>
              <button onClick={() => setOpen(false)} aria-label="بستن" className="rounded-lg p-1.5 hover:bg-white/15 transition-colors">
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>

          {/* body */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain" style={{ WebkitOverflowScrolling: "touch" }}>
            {tab === "home" && (
              <HomeTab
                agents={agents}
                statusLine={statusLine}
                onStartChat={startOrOpenChat}
                onOpenThread={openThread}
                conversations={conversations}
              />
            )}
            {tab === "home" && <FaqSection guide={guide} onStartChat={startOrOpenChat} />}
            {tab === "home" && <KnowledgeSearch onStartChat={startOrOpenChat} />}

            {tab === "chats" && (
              <ChatsTab
                identity={identity}
                conversations={conversations}
                activeConversationId={activeConversationId}
                onOpenThread={openThread}
                onBackToList={() => setActiveConversationId(null)}
                onConversationCreated={onConversationCreated}
                onConversationChanged={onConversationClosedStateChange}
                streamConnected={streamConnected}
              />
            )}

            {tab === "guide" && <GuideTab guide={guide} onEnsure={ensureGuide} />}
          </div>

          {/* bottom nav */}
          <nav className="shrink-0 grid grid-cols-3 border-t bg-card" aria-label="منوی پشتیبانی">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                onClick={() => {
                  if (item.key === "chats" && activeConversationId) { setTab("chats"); return; }
                  setTab(item.key);
                  if (item.key === "guide" || item.key === "home") ensureGuide();
                }}
                className={cn(
                  "relative flex flex-col items-center gap-1 py-2.5 text-[11px] font-bold transition-colors",
                  tab === item.key ? "text-primary" : "text-muted-foreground hover:text-foreground"
                )}
                aria-current={tab === item.key ? "page" : undefined}
              >
                <item.icon className="h-5 w-5" />
                {item.label}
                {item.badge > 0 && (
                  <span className="absolute top-1.5 left-1/2 translate-x-4 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-black flex items-center justify-center">
                    {faNum(item.badge > 9 ? "9+" : item.badge)}
                  </span>
                )}
                {tab === item.key && <span className="absolute -bottom-px inset-x-6 h-0.5 rounded-full bg-primary" />}
              </button>
            ))}
          </nav>
        </div>
      )}
    </>,
    document.body
  );
}

// ───────────────────────── home tab ─────────────────────────

function HomeTab({
  agents,
  statusLine,
  onStartChat,
  onOpenThread,
  conversations,
}: {
  agents: AgentT[];
  statusLine: { text: string; tone: "online" | "busy" | "waiting" | "offline" | "error"; dot: string };
  onStartChat: () => void;
  onOpenThread: (id: string) => void;
  conversations: ConversationT[];
}) {
  const onlineAgents = agents.filter((a) => a.online);
  const activeConv = conversations.find((c) => c.status !== "CLOSED");
  return (
    <div className="p-3 space-y-3">
      {/* start-chat card */}
      <button
        onClick={activeConv ? () => onOpenThread(activeConv.id) : onStartChat}
        className="w-full rounded-2xl bg-gradient-to-l from-primary via-primary to-primary/85 text-primary-foreground p-4 text-right shadow-md hover:shadow-lg active:scale-[0.99] transition-all"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-base font-black">ارسال پیام برای ما</div>
            <div className="mt-1 text-xs text-primary-foreground/85 leading-5">
              کارشناسان ویلاسنتو پاسخگوی سؤالات شما هستند.
            </div>
            {onlineAgents.length > 0 && (
              <div className="mt-2 flex items-center gap-1.5 text-[11px] text-primary-foreground/90">
                <Users className="h-3.5 w-3.5" />
                {faNum(onlineAgents.length)} کارشناس آنلاین
              </div>
            )}
          </div>
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15">
            <ChevronLeft className="h-5 w-5" />
          </span>
        </div>
        {onlineAgents.length > 0 && (
          <div className="mt-3 flex items-center gap-1.5">
            {onlineAgents.slice(0, 4).map((a) => (
              <span key={a.id} className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-[11px] font-black overflow-hidden" title={a.name ?? "کارشناس"}>
                {a.avatarUrl ? <img src={a.avatarUrl} alt={a.name ?? ""} className="h-full w-full object-cover" /> : (a.name?.trim()?.[0] ?? "؟")}
              </span>
            ))}
            {onlineAgents.length > 4 && <span className="text-[11px] text-primary-foreground/80">+{faNum(onlineAgents.length - 4)}</span>}
          </div>
        )}
      </button>

      {/* real support status */}
      <div className="flex items-center gap-2 rounded-xl border bg-muted/40 px-3 py-2.5 text-xs font-bold">
        <Circle className={cn("h-2.5 w-2.5 fill-current", statusLine.dot)} />
        <span className="text-muted-foreground font-normal">{statusLine.text}</span>
      </div>

      {activeConv && (
        <button onClick={() => onOpenThread(activeConv.id)} className="w-full rounded-xl border border-dashed border-primary/40 bg-primary/5 px-3 py-2.5 text-xs font-bold text-primary flex items-center justify-between hover:bg-primary/10 transition-colors">
          <span>ادامه گفتگوی اخیر شما</span>
          <ChevronLeft className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

// ───────────────────────── knowledge search ─────────────────────────

function KnowledgeSearch({ onStartChat }: { onStartChat: () => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ faqs: { id: string; question: string; answer: string }[]; articles: { id: string; title: string; slug: string; excerpt: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!q.trim()) { setResults(null); setBusy(false); return; }
    setBusy(true);
    timer.current = setTimeout(async () => {
      try {
        const d = await jget<{ faqs: { id: string; question: string; answer: string }[]; articles: { id: string; title: string; slug: string; excerpt: string }[] }>(`/api/support/knowledge?q=${encodeURIComponent(q.trim())}`);
        setResults(d);
      } catch { setResults(null); }
      setBusy(false);
    }, 400);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [q]);

  return (
    <div className="px-3 pb-3 space-y-2">
      <div className="relative">
        <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="جست‌وجو در پایگاه دانش…"
          className="w-full rounded-xl border bg-background pr-9 pl-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ring/40"
          aria-label="جست‌وجوی پایگاه دانش"
        />
        {busy && <Loader2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-muted-foreground" />}
      </div>
      {results && (results.faqs.length > 0 || results.articles.length > 0) ? (
        <div className="rounded-xl border divide-y">
          {results.faqs.slice(0, 4).map((f) => (
            <details key={f.id} className="group px-3 py-2.5">
              <summary className="cursor-pointer list-none text-xs font-bold flex items-center justify-between gap-2">
                <span className="min-w-0">{f.question}</span>
                <ChevronLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-open:rotate-90 transition-transform" />
              </summary>
              <p className="mt-1.5 text-[11px] text-muted-foreground leading-5">{f.answer}</p>
            </details>
          ))}
          {results.articles.slice(0, 3).map((a) => (
            <a key={a.id} href={`/article/${a.slug}`} className="block px-3 py-2.5 hover:bg-muted/50 transition-colors">
              <div className="text-xs font-bold flex items-center gap-1.5">
                <BookOpenText className="h-3.5 w-3.5 text-primary shrink-0" /> {a.title}
                <ExternalLink className="h-3 w-3 text-muted-foreground" />
              </div>
              {a.excerpt && <p className="mt-1 text-[11px] text-muted-foreground line-clamp-1">{a.excerpt}</p>}
            </a>
          ))}
        </div>
      ) : q.trim() && !busy ? (
        <div className="rounded-xl border border-dashed px-3 py-3 text-center">
          <p className="text-xs text-muted-foreground">موردی در پایگاه دانش پیدا نشد.</p>
          <button onClick={onStartChat} className="mt-2 text-xs font-black text-primary hover:underline">
            با پشتیبانی ویلاسنتو گفتگو کنید
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ───────────────────────── FAQ section ─────────────────────────

function FaqSection({ guide, onStartChat }: { guide: GuideT | null; onStartChat: () => void }) {
  const faqs = guide?.faqs ?? [];
  const grouped = useMemo(() => {
    const map = new Map<string, typeof faqs>();
    for (const f of faqs) {
      const key = f.category || "GENERAL";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(f);
    }
    return [...map.entries()];
  }, [faqs]);

  if (!guide) {
    return <div className="px-3 pb-4"><div className="h-24 animate-pulse rounded-xl bg-muted" /></div>;
  }
  if (faqs.length === 0) return null;

  return (
    <div className="px-3 pb-4 space-y-3">
      <div className="text-xs font-black text-muted-foreground">سؤالات متداول</div>
      <Accordion type="single" collapsible className="rounded-xl border bg-background overflow-hidden">
        {grouped.map(([cat, items]) => (
          <div key={cat}>
            <div className="bg-muted/60 px-3 py-1.5 text-[10px] font-black text-muted-foreground">
              {FAQ_CATEGORY_LABELS[cat] ?? cat}
            </div>
            {items.map((f, i) => (
              <AccordionItem key={f.id} value={`${cat}-${i}`} className="border-b last:border-b-0">
                <AccordionTrigger className="px-3 py-2.5 text-right text-xs font-bold hover:no-underline">
                  {f.question}
                </AccordionTrigger>
                <AccordionContent className="px-3 pb-3 text-[11px] leading-5 text-muted-foreground">
                  {f.answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </div>
        ))}
      </Accordion>
      <button
        onClick={onStartChat}
        className="w-full rounded-xl border border-primary/30 bg-primary/5 px-3 py-3 text-right hover:bg-primary/10 transition-colors"
      >
        <div className="text-xs font-black text-primary">هنوز سؤالتان پاسخ داده نشده است؟</div>
        <div className="mt-0.5 text-[11px] text-muted-foreground">با پشتیبانی ویلاسنتو گفتگو کنید.</div>
      </button>
    </div>
  );
}

// ───────────────────────── guide tab ─────────────────────────

function GuideTab({ guide, onEnsure }: { guide: GuideT | null; onEnsure: () => void }) {
  useEffect(() => { onEnsure(); }, [onEnsure]);
  if (!guide) return <div className="p-3 space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-20 animate-pulse rounded-xl bg-muted" />)}</div>;

  return (
    <div className="p-3 space-y-3">
      <div className="text-xs font-black text-muted-foreground">راهنمای شروع فعالیت در ویلاسنتو</div>
      <div className="grid grid-cols-2 gap-2">
        <a href="/#/host" className="rounded-xl border bg-background p-3 text-xs font-bold hover:border-primary/40 transition-colors">
          <Plus className="mb-1.5 h-4 w-4 text-primary" />
          ثبت آگهی ملک
        </a>
        <a href="/#/articles" className="rounded-xl border bg-background p-3 text-xs font-bold hover:border-primary/40 transition-colors">
          <BookOpenText className="mb-1.5 h-4 w-4 text-primary" />
          مقالات آموزشی
        </a>
      </div>

      {guide.categories.length > 0 && (
        <>
          <div className="text-xs font-black text-muted-foreground">دسته‌بندی مقالات</div>
          <div className="flex flex-wrap gap-1.5">
            {guide.categories.map((c) => (
              <a key={c.id} href="/#/articles" className="rounded-full border px-3 py-1.5 text-[11px] font-bold hover:border-primary/40 hover:text-primary transition-colors">
                {c.name}
              </a>
            ))}
          </div>
        </>
      )}

      <div className="text-xs font-black text-muted-foreground">مقالات آموزشی</div>
      {guide.articles.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">هنوز مقاله‌ای منتشر نشده است.</p>
      ) : (
        <div className="space-y-2">
          {guide.articles.slice(0, 10).map((a) => (
            <a key={a.id} href={`/article/${a.slug}`} className="flex items-center gap-3 rounded-xl border bg-background p-2.5 hover:border-primary/40 transition-colors">
              {a.coverUrl && <img src={a.coverUrl} alt="" className="h-12 w-16 rounded-lg object-cover shrink-0" loading="lazy" />}
              <div className="min-w-0">
                <div className="text-xs font-bold line-clamp-1">{a.title}</div>
                {a.excerpt && <div className="mt-0.5 text-[11px] text-muted-foreground line-clamp-2 leading-5">{a.excerpt}</div>}
                <div className="mt-1 text-[10px] text-muted-foreground">{faShortDate(a.publishedAt)}</div>
              </div>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── chats tab ─────────────────────────

function ChatsTab({
  identity,
  conversations,
  activeConversationId,
  onOpenThread,
  onBackToList,
  onConversationCreated,
  onConversationChanged,
  streamConnected,
}: {
  identity: IdentityT | null;
  conversations: ConversationT[];
  activeConversationId: string | null;
  onOpenThread: (id: string) => void;
  onBackToList: () => void;
  onConversationCreated: (c: ConversationT) => void;
  onConversationChanged: () => void;
  streamConnected: boolean;
}) {
  const active = conversations.find((c) => c.id === activeConversationId);
  if (activeConversationId && active) {
    return (
      <ChatThread
        conversation={active}
        onBack={onBackToList}
        onChanged={onConversationChanged}
      />
    );
  }
  if (activeConversationId && !active) {
    // conversation opened by id (e.g. from notification) but list not loaded yet
    return <ThreadLoader conversationId={activeConversationId} onLoaded={(c) => { onConversationCreated(c); }} onBack={onBackToList} />;
  }

  return (
    <div className="p-3 space-y-3">
      <NewConversationCard identity={identity} onCreated={onConversationCreated} />

      <div className="text-xs font-black text-muted-foreground">گفتگوهای قبلی</div>
      {conversations.length === 0 ? (
        <div className="rounded-xl border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
          هنوز گفتگویی نداشته‌اید. از کارت بالا شروع کنید.
        </div>
      ) : (
        <div className="space-y-2">
          {conversations.map((c) => (
            <button
              key={c.id}
              onClick={() => onOpenThread(c.id)}
              className={cn(
                "w-full rounded-xl border bg-background p-3 text-right hover:border-primary/40 transition-colors",
                c.unreadForUser > 0 && "border-primary/50 bg-primary/5"
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-black line-clamp-1">{c.subject || c.categoryLabel}</div>
                  <div className="mt-1 text-[11px] text-muted-foreground line-clamp-1">
                    {c.lastMessage
                      ? `${c.lastMessage.senderType === "AGENT" ? "پشتیبانی: " : "شما: "}${c.lastMessage.messageType === "FILE" ? "فایل پیوست" : c.lastMessage.content}`
                      : "بدون پیام"}
                  </div>
                </div>
                <div className="shrink-0 flex flex-col items-end gap-1">
                  <span className="text-[10px] text-muted-foreground">{faShortDate(c.lastMessageAt)}</span>
                  {c.unreadForUser > 0 ? (
                    <span className="min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-black flex items-center justify-center">{faNum(c.unreadForUser)}</span>
                  ) : (
                    <span className={cn("text-[10px] rounded-full px-1.5 py-0.5 border", c.status === "CLOSED" ? "bg-muted text-muted-foreground" : "bg-emerald-50 text-emerald-700 border-emerald-200")}>
                      {c.statusLabel}
                    </span>
                  )}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
      {!streamConnected && (
        <div className="text-[10px] text-muted-foreground text-center">اتصال لحظه‌ای برقرار نیست؛ پیام‌ها پس از ارسال ذخیره می‌شوند.</div>
      )}
    </div>
  );
}

function ThreadLoader({ conversationId, onLoaded, onBack }: { conversationId: string; onLoaded: (c: ConversationT) => void; onBack: () => void }) {
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const d = await jget<{ conversation: ConversationT }>(`/api/support/messages?conversationId=${encodeURIComponent(conversationId)}`);
        if (alive && d.conversation) onLoaded(d.conversation);
      } catch { if (alive) onBack(); }
    })();
    return () => { alive = false; };
  }, [conversationId, onLoaded, onBack]);
  return <div className="p-4"><div className="h-32 animate-pulse rounded-xl bg-muted" /></div>;
}

// ───────────────────────── new conversation ─────────────────────────

function NewConversationCard({ identity, onCreated }: { identity: IdentityT | null; onCreated: (c: ConversationT) => void }) {
  const ctx = (getSupportContext() ?? contextFromLocation()) as SupportPageContext | null;
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("");
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const conv = await jpost<ConversationT>("/api/support/conversations", {
        subject: subject.trim() || undefined,
        category: category || undefined,
        guestName: identity?.kind === "guest" && guestName.trim() ? guestName.trim() : undefined,
        guestPhone: identity?.kind === "guest" && guestPhone.trim() ? guestPhone.trim() : undefined,
        context: ctx ? { type: ctx.type, id: ctx.id, title: ctx.title, url: ctx.url, image: ctx.image, step: ctx.step, note: ctx.note } : undefined,
      });
      toast.success("گفتگو ایجاد شد؛ پیام خود را بنویسید.");
      onCreated(conv);
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  };

  const ctxLabel = ctx ? (ctx.title || (ctx.type === "PROPERTY" ? "آگهی ملک" : ctx.type === "STAY" ? "اقامتگاه" : "فرآیند ثبت آگهی")) : null;

  return (
    <div className="rounded-2xl border bg-background p-3 space-y-3">
      <div className="text-xs font-black">شروع گفت‌وگوی جدید</div>
      {ctxLabel && (
        <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-2 text-[11px]">
          <ExternalLink className="h-3.5 w-3.5 text-primary shrink-0" />
          <span className="text-muted-foreground">موضوع مرتبط:</span>
          <span className="font-bold line-clamp-1 min-w-0 flex-1">{ctxLabel}</span>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="موضوع درخواست (اختیاری)"
          className="rounded-lg border bg-background px-2 py-2 text-[11px] outline-none focus:ring-2 focus:ring-ring/40 col-span-2">
          <option value="">انتخاب موضوع درخواست (اختیاری)</option>
          {CATEGORY_OPTIONS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="موضوع (اختیاری)" maxLength={120}
          className="col-span-2 rounded-lg border bg-background px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-ring/40" />
        {identity?.kind === "guest" && (
          <>
            <input value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="نام شما (اختیاری)" maxLength={60}
              className="rounded-lg border bg-background px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-ring/40" />
            <input value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} placeholder="موبایل (اختیاری)" inputMode="tel" dir="ltr" maxLength={20}
              className="rounded-lg border bg-background px-3 py-2 text-xs text-left outline-none focus:ring-2 focus:ring-ring/40" />
          </>
        )}
      </div>
      <button
        onClick={create}
        disabled={busy}
        className="w-full rounded-xl bg-primary text-primary-foreground py-2.5 text-xs font-black hover:bg-primary/90 active:scale-[0.99] transition-all disabled:opacity-60 flex items-center justify-center gap-2"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        شروع گفتگو
      </button>
      <p className="text-[10px] text-muted-foreground leading-4">
        گفتگو برای شما ذخیره می‌شود و می‌توانید بعداً ادامه دهید.
      </p>
    </div>
  );
}

// ───────────────────────── chat thread ─────────────────────────

type TmpMessage = MessageT & { tmp?: true; failed?: boolean; progress?: number };

function ChatThread({ conversation, onBack, onChanged }: { conversation: ConversationT; onBack: () => void; onChanged: () => void }) {
  const [messages, setMessages] = useState<TmpMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [typingAgent, setTypingAgent] = useState(false);
  const [uploading, setUploading] = useState<{ name: string; size: number; progress: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const bottomAnchor = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSent = useRef(0);

  const scrollToBottom = useCallback((smooth = true) => {
    requestAnimationFrame(() => {
      bottomAnchor.current?.scrollIntoView({ behavior: smooth ? "smooth" : "instant", block: "end" });
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await jget<{ conversation: ConversationT; messages: MessageT[]; hasMore: boolean }>(`/api/support/messages?conversationId=${encodeURIComponent(conversation.id)}`);
      setMessages(d.messages ?? []);
      setHasMore(d.hasMore);
      scrollToBottom(false);
      jpost("/api/support/read", { conversationId: conversation.id }).catch(() => {});
    } catch (e) {
      toast.error((e as Error).message);
    }
    setLoading(false);
  }, [conversation.id, scrollToBottom]);

  useEffect(() => { load(); }, [load]);

  // listen for live messages of this conversation (from the global SSE relay)
  useEffect(() => {
    const onEvt = (e: Event) => {
      if (e.type === "vs-support-reconnect") { load(); return; }
      const ev = (e as CustomEvent).detail as SupportStreamEvent;
      if (ev.name === "message") {
        const msg = ev.data as unknown as MessageT;
        if (msg.conversationId !== conversation.id) return;
        setMessages((list) => {
          if (list.some((m) => m.id === msg.id)) return list;
          return [...list.filter((m) => !m.tmp || m.content !== msg.content || m.messageType !== msg.messageType), msg];
        });
        scrollToBottom();
        if (msg.senderType !== "USER" && document.visibilityState === "visible") {
          jpost("/api/support/read", { conversationId: conversation.id }).catch(() => {});
        }
        if (msg.senderType === "AGENT") setTypingAgent(false);
      } else if (ev.name === "typing") {
        const d = ev.data as { conversationId: string; senderType: string; isTyping: boolean };
        if (d.conversationId !== conversation.id) return;
        if (d.senderType === "AGENT") {
          setTypingAgent(d.isTyping);
          if (d.isTyping) {
            if (typingTimer.current) clearTimeout(typingTimer.current);
            typingTimer.current = setTimeout(() => setTypingAgent(false), 5000);
          }
        }
      } else if (ev.name === "read") {
        const d = ev.data as { conversationId: string; kind: string; at?: string };
        if (d.conversationId !== conversation.id) return;
        if (d.kind === "READ") {
          setMessages((list) => list.map((m) => (m.senderType === "USER" && !m.readAt ? { ...m, status: "READ", readAt: d.at ?? new Date().toISOString(), deliveredAt: m.deliveredAt ?? d.at ?? null } : m)));
        } else if (d.kind === "DELIVERED" || d.kind === "DELIVERED_BATCH") {
          setMessages((list) => list.map((m) => (m.senderType === "USER" && !m.deliveredAt ? { ...m, deliveredAt: d.at ?? new Date().toISOString(), status: m.status === "READ" ? "READ" : "DELIVERED" } : m)));
        }
      } else if (ev.name === "conversation") {
        const conv = ev.data as unknown as ConversationT;
        if (conv.id === conversation.id) onChanged();
      }
    };
    window.addEventListener("vs-support-event", onEvt);
    window.addEventListener("vs-support-reconnect", onEvt);
    return () => {
      window.removeEventListener("vs-support-event", onEvt);
      window.removeEventListener("vs-support-reconnect", onEvt);
    };
  }, [conversation.id, onChanged, scrollToBottom, load]);

  const pushOptimistic = (m: TmpMessage) => setMessages((l) => [...l, m]);

  const sendText = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setText("");
    setSending(true);
    const tmpId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const tmp: TmpMessage = {
      id: tmpId, conversationId: conversation.id, senderType: "USER", messageType: "TEXT",
      content: t, fileUrl: null, fileName: null, fileSize: null, fileMime: null,
      status: "SENDING", deliveredAt: null, readAt: null, createdAt: new Date().toISOString(), tmp: true,
    };
    pushOptimistic(tmp);
    scrollToBottom();
    try {
      const d = await jpost<{ message: MessageT }>("/api/support/messages", { conversationId: conversation.id, text: t, messageType: "TEXT" });
      setMessages((l) => l.map((m) => (m.id === tmpId ? { ...d.message, senderType: "USER" } : m)));
      // auto-create context note: none (context lives on conversation only)
    } catch (e) {
      setMessages((l) => l.map((m) => (m.id === tmpId ? { ...m, status: "FAILED", failed: true } : m)));
      toast.error((e as Error).message);
    }
    setSending(false);
  };

  const sendFile = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) {
      toast.error("حجم فایل باید کمتر از ۱۰ مگابایت باشد");
      return;
    }
    setUploading({ name: file.name, size: file.size, progress: 0 });
    try {
      const up = await uploadFile(file, (pct) => setUploading((u) => (u ? { ...u, progress: pct } : u)));
      const tmpId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const tmp: TmpMessage = {
        id: tmpId, conversationId: conversation.id, senderType: "USER", messageType: "FILE",
        content: "", fileUrl: null, fileName: file.name, fileSize: up.size, fileMime: up.mime,
        status: "SENDING", deliveredAt: null, readAt: null, createdAt: new Date().toISOString(), tmp: true,
      };
      pushOptimistic(tmp);
      scrollToBottom();
      const d = await jpost<{ message: MessageT }>("/api/support/messages", {
        conversationId: conversation.id, messageType: "FILE", fileRef: up.fileRef,
        fileName: file.name, fileSize: up.size, fileMime: up.mime,
      });
      setMessages((l) => l.map((m) => (m.id === tmpId ? { ...d.message, senderType: "USER" } : m)));
    } catch (e) {
      toast.error((e as Error).message);
    }
    setUploading(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const retry = async (m: TmpMessage) => {
    if (m.messageType === "TEXT") {
      setMessages((l) => l.map((x) => (x.id === m.id ? { ...x, status: "SENDING", failed: false } : x)));
      try {
        const d = await jpost<{ message: MessageT }>("/api/support/messages", { conversationId: conversation.id, text: m.content, messageType: "TEXT" });
        setMessages((l) => l.map((x) => (x.id === m.id ? { ...d.message, senderType: "USER" } : x)));
      } catch (e) {
        setMessages((l) => l.map((x) => (x.id === m.id ? { ...x, status: "FAILED", failed: true } : x)));
        toast.error((e as Error).message);
      }
    }
  };

  const loadOlder = async () => {
    const first = messages.find((m) => !m.tmp);
    if (!first || !hasMore) return;
    try {
      const d = await jget<{ messages: MessageT[]; hasMore: boolean }>(`/api/support/messages?conversationId=${encodeURIComponent(conversation.id)}&before=${encodeURIComponent(first.id)}`);
      setMessages((l) => [...d.messages, ...l]);
      setHasMore(d.hasMore);
    } catch (e) { toast.error((e as Error).message); }
  };

  const onType = () => {
    const now = Date.now();
    if (now - lastTypingSent.current > 2500) {
      lastTypingSent.current = now;
      jpost("/api/support/typing", { conversationId: conversation.id, isTyping: true }).catch(() => {});
    }
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      jpost("/api/support/typing", { conversationId: conversation.id, isTyping: false }).catch(() => {});
    }, 4000);
  };

  const closed = conversation.status === "CLOSED";
  const ctx = conversation.context as { title?: string; url?: string; step?: string; note?: string } | null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* thread header */}
      <div className="flex items-center gap-2 border-b bg-muted/30 px-3 py-2 shrink-0">
        <button onClick={onBack} aria-label="بازگشت به لیست گفتگوها" className="rounded-lg p-1 hover:bg-muted">
          <ChevronLeft className="h-4 w-4 rotate-180" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-black line-clamp-1">{conversation.subject || conversation.categoryLabel}</div>
          <div className="text-[10px] text-muted-foreground">{conversation.statusLabel}</div>
        </div>
        <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-bold", closed ? "bg-muted text-muted-foreground" : "bg-emerald-50 text-emerald-700 border-emerald-200")}>
          {conversation.statusLabel}
        </span>
      </div>

      {/* context card — real entity of the page the chat started from */}
      {(conversation.relatedEntityType || ctx?.title) && (
        <div className="mx-3 mt-2 rounded-xl border border-primary/25 bg-primary/5 px-3 py-2 shrink-0">
          <div className="text-[10px] text-muted-foreground">این گفتگو از این صفحه شروع شده:</div>
          <div className="mt-0.5 text-xs font-bold line-clamp-1">{ctx?.title || conversation.contextTitle || conversation.categoryLabel}</div>
          {ctx?.step && <div className="text-[10px] text-muted-foreground mt-0.5">مرحله: {ctx.step}</div>}
          {ctx?.note && <div className="text-[10px] text-muted-foreground mt-0.5">توضیح: {ctx.note}</div>}
          {ctx?.url && <a href={ctx.url} className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-primary hover:underline">مشاهده صفحه <ExternalLink className="h-3 w-3" /></a>}
        </div>
      )}

      {/* messages */}
      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2" style={{ WebkitOverflowScrolling: "touch" }}>
        {loading ? (
          <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-muted" />)}</div>
        ) : (
          <>
            {hasMore && (
              <button onClick={loadOlder} className="mx-auto block rounded-full border px-3 py-1 text-[11px] font-bold text-muted-foreground hover:text-foreground">
                پیام‌های قدیمی‌تر
              </button>
            )}
            {messages.length === 0 && (
              <div className="py-8 text-center text-xs text-muted-foreground">اولین پیام را بنویسید…</div>
            )}
            {messages.map((m) => <Bubble key={m.id} m={m} onRetry={retry} />)}
            {typingAgent && (
              <div className="flex justify-start">
                <div className="rounded-2xl rounded-tr-sm bg-muted px-3.5 py-2.5 text-xs text-muted-foreground animate-pulse">
                  در حال نوشتن…
                </div>
              </div>
            )}
            <div ref={bottomAnchor} />
          </>
        )}
      </div>

      {/* composer */}
      <div className="shrink-0 border-t bg-card p-2.5">
        {closed ? (
          <div className="rounded-xl bg-muted px-3 py-2.5 text-center text-xs text-muted-foreground">
            این گفتگو بسته شده است. برای موضوع جدید گفتگوی تازه‌ای شروع کنید.
          </div>
        ) : (
          <>
            {uploading && (
              <div className="mb-2 flex items-center gap-2 rounded-xl border bg-muted/40 px-2.5 py-2">
                <FileText className="h-4 w-4 text-primary shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-bold line-clamp-1">{uploading.name}</div>
                  <div className="mt-1 h-1 rounded-full bg-muted overflow-hidden">
                    <div className="h-full bg-primary transition-all" style={{ width: `${uploading.progress}%` }} />
                  </div>
                </div>
                <span className="text-[10px] text-muted-foreground shrink-0">{faNum(uploading.progress)}٪</span>
              </div>
            )}
            <div className="flex items-end gap-1.5">
              <input
                ref={fileRef}
                type="file"
                accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) sendFile(f); }}
                aria-hidden="true"
              />
              <button
                onClick={() => fileRef.current?.click()}
                aria-label="پیوست فایل"
                title={FILE_OK}
                className="rounded-xl p-2.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors shrink-0"
              >
                <Paperclip className="h-5 w-5" />
              </button>
              <textarea
                value={text}
                onChange={(e) => { setText(e.target.value); onType(); }}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendText(); } }}
                rows={1}
                maxLength={2000}
                placeholder="پیام خود را بنویسید…"
                aria-label="متن پیام"
                className="flex-1 resize-none rounded-xl border bg-background px-3 py-2.5 text-xs leading-5 outline-none focus:ring-2 focus:ring-ring/40 max-h-24"
              />
              <button
                onClick={sendText}
                disabled={sending || !text.trim()}
                aria-label="ارسال پیام"
                className="rounded-xl bg-primary text-primary-foreground p-2.5 hover:bg-primary/90 active:scale-95 transition-all disabled:opacity-40 shrink-0"
              >
                <Send className="h-5 w-5 -scale-x-100" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Bubble({ m, onRetry }: { m: TmpMessage; onRetry: (m: TmpMessage) => void }) {
  const own = m.senderType === "USER";
  const time = faTime(m.createdAt);
  const ticks = own && !m.tmp && !m.failed ? (
    m.readAt ? <CheckCheck className="h-3.5 w-3.5 text-sky-300" aria-label="خوانده شده" />
      : m.deliveredAt ? <CheckCheck className="h-3.5 w-3.5 opacity-70" aria-label="تحویل شده" />
        : <Check className="h-3.5 w-3.5 opacity-70" aria-label="ارسال شده" />
  ) : own && m.failed ? <AlertTriangle className="h-3.5 w-3.5 text-red-300" aria-label="ناموفق" />
    : own && m.tmp ? <Clock3 className="h-3.5 w-3.5 opacity-70 animate-pulse" aria-label="در حال ارسال" />
      : null;

  return (
    <div className={cn("flex flex-col", own ? "items-end" : "items-start")}>
      {!own && m.senderName && <span className="mb-0.5 px-1 text-[10px] font-bold text-muted-foreground">{m.senderName}</span>}
      <div className={cn(
        "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-5 shadow-sm",
        own ? "bg-primary text-primary-foreground rounded-tl-sm" : "bg-muted rounded-tr-sm"
      )}>
        {m.messageType === "FILE" && m.fileUrl ? (
          m.fileMime?.startsWith("image/") ? (
            <a href={`/api/support/file/${m.id}`} target="_blank" rel="noopener noreferrer" className="block">
              <img src={`/api/support/file/${m.id}`} alt={m.fileName ?? "تصویر"} className="max-h-44 rounded-lg" loading="lazy" />
            </a>
          ) : (
            <a href={`/api/support/file/${m.id}`} target="_blank" rel="noopener noreferrer" className={cn("flex items-center gap-2 rounded-lg px-2 py-1.5", own ? "bg-white/10" : "bg-background")}>
              <FileText className="h-4 w-4 shrink-0" />
              <span className="min-w-0">
                <span className="block text-[11px] font-bold line-clamp-1">{m.fileName}</span>
                <span className="block text-[10px] opacity-70">{faSize(m.fileSize)}</span>
              </span>
            </a>
          )
        ) : (
          <span className="whitespace-pre-wrap break-words">{m.content}</span>
        )}
        <span className={cn("mt-1 flex items-center gap-1 text-[9px]", own ? "justify-start" : "justify-end", own ? "text-primary-foreground/70" : "text-muted-foreground")}>
          {time}
          {ticks}
        </span>
      </div>
      {m.failed && (
        <button onClick={() => onRetry(m)} className="mt-1 flex items-center gap-1 text-[10px] font-bold text-red-500 hover:underline">
          <RotateCcw className="h-3 w-3" /> ارسال مجدد
        </button>
      )}
    </div>
  );
}
