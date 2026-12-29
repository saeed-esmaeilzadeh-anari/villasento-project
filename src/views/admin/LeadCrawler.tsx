"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, ChevronDown, ChevronUp, Download, ExternalLink, FileSpreadsheet,
  Images, Loader2, MapPin, Play, RefreshCw, Radar, Square, XCircle, ShieldCheck, Plug, Stethoscope,
} from "lucide-react";
import { api } from "@/lib/api";
import { faDateTime, faNum } from "@/lib/fa";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

// ─────────────────────── types (mirror server payloads) ───────────────────────

type CrawlerConfig = {
  categories: { value: string; label: string }[];
  sheypoorAliases: Record<string, string>;
  defaults: { maxItems: number; maxPages: number; delayMs: number; includeImages: boolean };
  limits: { maxItems: number; maxPages: number; minDelayMs: number; maxDelayMs: number };
  note: string;
};

type CrawlRun = {
  id: string;
  status: "running" | "done" | "stopped" | "failed" | "interrupted";
  requestedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  requestedBy?: { id: string; phone: string; fullName: string | null };
  params: {
    source: "divar" | "sheypoor" | "both";
    city: string;
    category: string;
    divarCityName: string | null;
    divarCategory: string;
    sheypoorCityPath: string;
    sheypoorCategory: string;
    maxItems: number;
    maxPages: number;
    delayMs: number;
    includeImages: boolean;
    divarCookieProvided: boolean;
    sheypoorCookieProvided?: boolean;
  };
  dayDir: string;
  dir: string;
  excelFile: string | null;
  jsonlFile: string | null;
  progress: { phase: string; collected: number; processed: number; total: number; imagesSaved: number };
  result: {
    leads: number;
    phonesOk: number;
    imagesSaved: number;
    stopped: boolean;
    blocked: { divar: boolean; sheypoor: boolean };
    perSource: { divar: number; sheypoor: number };
    errors: string[];
  } | null;
  error: string | null;
};

type CityHit = { id: string | number; name: string; slug: string };

type ItemSummary = {
  source: string;
  code: string;
  title: string;
  city: string;
  district: string;
  postedAt: string;
  priceText: string | number;
  phones: string[];
  phoneStatus: string;
  link: string;
  imageFiles: string[];
};

type CrawlRunDetail = CrawlRun & { items: ItemSummary[] };

// ─────────────────────── labels ───────────────────────

const STATUS_FA: Record<string, string> = {
  running: "در حال اجرا",
  done: "تکمیل شد",
  stopped: "متوقف‌شده (دستی)",
  failed: "ناموفق",
  interrupted: "ناتمام (قطع‌شده)",
};

const PHASE_FA: Record<string, string> = {
  init: "آماده‌سازی",
  "divar.search": "جستجوی فهرست دیوار",
  "divar.details": "خواندن جزئیات دیوار",
  "sheypoor.search": "جستجوی فهرست شیپور",
  "sheypoor.details": "خواندن جزئیات شیپور",
  stopping: "در حال توقف",
  excel: "ساخت فایل اکسل",
  done: "پایان",
};

const PHONE_STATUS_FA: Record<string, string> = {
  ok: "دریافت شد",
  masked: "شماره در شیپور ماسک است — در همین مرورگر وارد حساب شیپور شوید و «اتصال حساب دیوار» را دوباره بزنید",
  detail_error: "خطا در خواندن جزئیات آگهی شیپور",
  login_required: "ورود مجدد به حساب دیوار لازم است.",
  session_expired: "نشست دیوار منقضی شده است؛ در مرورگر وارد حساب دیوار شوید.",
  rate_limited: "محدودیت موقت درخواست اعمال شده است؛ بعداً تلاش کنید.",
  captcha_required: "دیوار درخواست تأیید انسانی (کپچا) کرده است.",
  no_contact: "اطلاعات تماس این آگهی در دسترس نیست (بدون دکمه تماس).",
  not_available: "اطلاعات تماس این آگهی در دسترس نیست.",
  contact_not_found: "اطلاعات تماس این آگهی در دیوار پیدا نشد.",
  contact_not_available: "اطلاعات تماس این آگهی در دسترس نیست.",
  contact_endpoint_not_found: "سرویس تماس دیوار پاسخ ۴۰۴ داد (ناسازگاری قرارداد/نشست).",
  endpoint_contract_mismatch: "سرویس تماس دیوار پاسخ ۴۰۴ داد؛ قرارداد درخواست یا نشست هم‌خوان نیست.",
  ad_unavailable: "آگهی یا اطلاعات تماس دیگر در دسترس نیست (HTTP 410).",
  contact_restricted: "دسترسی به سرویس تماس توسط دیوار رد شده است.",
  unknown_access_denied: "دسترسی به سرویس تماس بدون توضیح رد شد.",
  skipped_session_restricted: "به‌دلیل محدودیت نشست/دسترسی، درخواست تماس ارسال نشد.",
  blocked: "مسدود",
  error: "خطا",
  busy: "افزونه مشغول تب قبلی است؛ بعداً تلاش می‌شود.",
  invalid_url: "لینک آگهی شیپور نامعتبر است.",
  error_injection: "خواندن صفحه در تب ناموفق بود؛ افزونه را Reload کنید.",
  error_tab: "باز کردن تب آگهی ناموفق بود.",
  not_logged_in: "ورود به حساب شیپور لازم است.",
};

const SOURCE_FA: Record<string, string> = { both: "دیوار + شیپور", divar: "دیوار", sheypoor: "شیپور" };

// ── single-ad manual diagnostic payloads (mirror of server types) ──

type DivarContactDiagnosticsUi = {
  httpStatus: number | null;
  responseType: string | null;
  errorCode: string | null;
  authRecognized: boolean | null;
  sessionExpired: boolean;
  captcha: boolean;
  contactActionAvailable: boolean | null;
  contract: string | null;
  restricted: boolean;
};

type DivarDiagnosticResult = {
  adCode: string;
  postFound: boolean;
  contactActionAvailable: boolean | null;
  phonesFound: number;
  phones?: string[];
  classification: string;
  messageFa: string;
  diagnostics: DivarContactDiagnosticsUi | null;
};

/** Where the diagnostic answer came from: the browser itself, or the server. */
type DiagOutcome = {
  source: "browser" | "server";
  phones: string[];
  diag: DivarDiagnosticResult;
};

function statusBadgeClass(status: string) {
  switch (status) {
    case "running": return "bg-blue-500/10 text-blue-600 border-blue-500/30";
    case "done": return "bg-emerald-500/10 text-emerald-600 border-emerald-500/30";
    case "stopped": return "bg-amber-500/10 text-amber-600 border-amber-500/30";
    case "failed": return "bg-red-500/10 text-red-600 border-red-500/30";
    default: return "bg-muted text-muted-foreground";
  }
}

/**
 * Sheypoor ad-link normalization (mirror of the extension v1.3.0 logic):
 * tasks can carry an absolute URL (apex/www/city-subdomain), a RELATIVE /v/…
 * path (Sheypoor's own listing markup) or nothing but the numeric ad id.
 * Apex is rewritten to the verified www host; anything off sheypoor.com is
 * rejected so no non-Sheypoor URL is ever dispatched to the extension.
 */
function normalizeSheypoorAdUrl(link: string | null | undefined, adId?: string | null): string | null {
  const raw = String(link ?? "").trim();
  try {
    if (raw) {
      const u = new URL(raw, "https://www.sheypoor.com/");
      if (u.protocol !== "https:") return null;
      let host = u.hostname.toLowerCase();
      if (host === "sheypoor.com") host = "www.sheypoor.com";
      if (!(host === "www.sheypoor.com" || host.endsWith(".sheypoor.com"))) return null;
      u.hostname = host;
      u.protocol = "https:";
      return u.toString();
    }
  } catch { /* fall through to the id fallback */ }
  const id = String(adId ?? "").trim();
  if (/^\d{6,15}$/.test(id)) return `https://www.sheypoor.com/v/${id}`;
  return null;
}

/** Persian labels for tab-runner reasons that PHONE_STATUS_FA does not cover. */
function sheypoorReasonFa(reason: string): string {
  switch (reason) {
    case "ok": return "شماره دریافت شد";
    case "busy": return "افزونه مشغول تب قبلی است؛ چند لحظه بعد دوباره تلاش می‌شود.";
    case "invalid_url": return "لینک آگهی شیپور نامعتبر است.";
    case "error_injection": return "خواندن صفحه در تب ناموفق بود؛ افزونه را Reload کنید.";
    case "error_tab": return "باز کردن تب آگهی ناموفق بود.";
    case "error": return "خطای ناشناخته در افزونه.";
    default:
      if (reason.startsWith("error_")) return "خطای شبکه در خواندن صفحه شیپور.";
      return PHONE_STATUS_FA[reason] ?? reason;
  }
}

// ─────────────────────── section ───────────────────────

export function LeadCrawlerSection() {
  const qc = useQueryClient();
  const runsQ = useQuery({
    queryKey: ["lead-crawler-runs"],
    queryFn: () => api.get<{ config: CrawlerConfig; runs: CrawlRun[] }>("/api/admin/lead-crawler"),
    // Live progress: poll while any run is executing (the manifest on disk is
    // updated by the executor after every item), otherwise no polling.
    refetchInterval: (query) =>
      (query.state.data?.runs ?? []).some((r) => r.status === "running") ? 3000 : false,
  });

  const runs = useMemo(() => runsQ.data?.runs ?? [], [runsQ.data]);
  const config = runsQ.data?.config;
  const activeRun = runs.find((r) => r.status === "running") ?? null;
  const anyRunning = Boolean(activeRun);

  // ── form state ──
  const [source, setSource] = useState<"both" | "divar" | "sheypoor">("both");
  const [city, setCity] = useState("");
  const [category, setCategory] = useState("villa");
  const [maxItems, setMaxItems] = useState("40");
  const [maxPages, setMaxPages] = useState("8");
  const [delayMs, setDelayMs] = useState("1200");
  const [includeImages, setIncludeImages] = useState(true);
  const [divarConnection, setDivarConnection] = useState<"unknown" | "connected" | "missing" | "disabled">("unknown");
  const [divarSessionDetected, setDivarSessionDetected] = useState(false);
  const [divarSessionExpiresInSeconds, setDivarSessionExpiresInSeconds] = useState<number | null>(null);
  const [divarSessionExpired, setDivarSessionExpired] = useState(false);
  const [sheypoorSessionDetected, setSheypoorSessionDetected] = useState(false);
  const [divarLastChecked, setDivarLastChecked] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [diagCode, setDiagCode] = useState("");
  const [diagResult, setDiagResult] = useState<DiagOutcome | null>(null);

  // ── Sheypoor manual diagnostic (mirror of the Divar one) ──
  // The operator pastes a Sheypoor ad URL (or the bare numeric id); the
  // extension opens the real page in a hidden tab of THIS browser (Contact
  // Tab Runner) and the retrieved number(s) — or the exact failure reason —
  // are shown here. This makes the Sheypoor path testable in one click,
  // without running a whole crawl.
  const [sheypoorDiagInput, setSheypoorDiagInput] = useState("");
  const [sheypoorDiag, setSheypoorDiag] = useState<{ url: string; phones: string[]; reason: string; via: string } | null>(null);
  const sheypoorDiagM = useMutation({
    mutationFn: async () => {
      const url = normalizeSheypoorAdUrl(sheypoorDiagInput.trim());
      if (!url) throw new Error("لینک آگهی شیپور نامعتبر است؛ مثل https://www.sheypoor.com/v/…html یا فقط شناسه عددی آگهی.");
      const response = await dispatchTaskMessage("TAB_SHEYPOOR_CONTACT", { url }, 45000);
      if (!response.ok) throw new Error(response.error || "افزونه پاسخ نداد؛ اتصال را بررسی کنید.");
      return {
        url,
        phones: ((response.result?.phones ?? []) as string[]).filter((p) => /^09\d{9}$/.test(p)),
        reason: (response.result?.reason as string) || "error",
        // via: (response.result?.via as string) || "",
        via: ((response.result as Record<string, unknown> | undefined)?.via as string) || "",
      };
    },
    onSuccess: (o) => {
      setSheypoorDiag(o);
      if (o.phones.length > 0) toast.success("شماره از صفحه آگهی خوانده شد.");
      else toast.error(sheypoorReasonFa(o.reason));
    },
    onError: (e) => toast.error(e.message),
  });

  // ── city search (debounced) ──
  const [cityQuery, setCityQuery] = useState("");
  const [cityHits, setCityHits] = useState<CityHit[]>([]);
  useEffect(() => {
    const q = cityQuery.trim();
    if (q.length < 2) { setCityHits([]); return; }
    const t = setTimeout(() => {
      api
        .get<{ cities: CityHit[] }>(`/api/admin/lead-crawler?cities=${encodeURIComponent(q)}`)
        .then((d) => setCityHits(d.cities ?? []))
        .catch(() => setCityHits([]));
    }, 300);
    return () => clearTimeout(t);
  }, [cityQuery]);

  const extensionMessage = (
    type: "PING" | "CONNECT" | "DISCONNECT" | "RUN" | "CONTACT_FETCH" | "SHEYPOOR_CONTACT_FETCH" | "TAB_SHEYPOOR_CONTACT",
    extra: Record<string, unknown> = {},
    timeoutMs = 12000,
  ) =>
    new Promise<{ ok: boolean; result?: { enabled?: boolean; sessionDetected?: boolean; sessionExpiresInSeconds?: number | null; sessionExpired?: boolean; sheypoorSessionDetected?: boolean; runId?: string; diagnostic?: DivarDiagnosticResult | null; reason?: string; phones?: string[]; httpStatus?: number; responseType?: string | null; restricted?: boolean }; error?: string }>((resolve, reject) => {
      const requestId = `vs-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const timeout = window.setTimeout(() => {
        window.removeEventListener("message", onMessage);
        reject(new Error("پل افزونه پاسخ نداد. در chrome://extensions > Details > Site access، دسترسی https://www.vilasento.ir را فعال کنید؛ سپس افزونه را Reload و صفحه ویلاسنتو را با Ctrl+Shift+R تازه‌سازی کنید."));
      }, timeoutMs);
      const onMessage = (event: MessageEvent) => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        const data = event.data;
        if (data?.channel !== "VILASENTO_DIVAR_BRIDGE" || data?.type !== "RESULT" || data?.requestId !== requestId) return;
        window.clearTimeout(timeout);
        window.removeEventListener("message", onMessage);
        resolve(data);
      };
      window.addEventListener("message", onMessage);
      window.postMessage({ channel: "VILASENTO_DIVAR_BRIDGE", type, requestId, ...extra }, window.location.origin);
    });

  const checkDivarConnection = async (type: "PING" | "CONNECT" | "DISCONNECT" = "PING") => {
    const response = await extensionMessage(type);
    if (!response.ok) throw new Error(response.error || "بررسی اتصال افزونه ناموفق بود.");
    const enabled = Boolean(response.result?.enabled);
    const detected = Boolean(response.result?.sessionDetected);
    setDivarConnection(type === "DISCONNECT" || !enabled ? "disabled" : detected ? "connected" : "missing");
    setDivarSessionDetected(detected);
    setDivarSessionExpiresInSeconds(response.result?.sessionExpiresInSeconds ?? null);
    setDivarSessionExpired(type === "DISCONNECT" ? false : Boolean(response.result?.sessionExpired));
    setSheypoorSessionDetected(type === "DISCONNECT" ? false : Boolean(response.result?.sheypoorSessionDetected));
    setDivarLastChecked(new Date().toISOString());
    return response.result;
  };

  // Self-healing bridge check: the mount PING can fail while the extension is
  // being reloaded or before the content script is ready — if it stays
  // "unknown" forever, the browser-assist loop would silently never engage
  // and every number would fall back to the blocked server path. Retry while
  // the bridge is not confirmed; once connected, refresh only during runs.
  const connectionRef = useRef(divarConnection);
  const anyRunningRef = useRef(anyRunning);
  useEffect(() => {
    connectionRef.current = divarConnection;
  }, [divarConnection]);
  useEffect(() => {
    anyRunningRef.current = anyRunning;
  }, [anyRunning]);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const attempt = async () => {
      const skip = connectionRef.current === "connected" && !anyRunningRef.current;
      if (!skip) {
        try {
          await checkDivarConnection("PING");
        } catch {
          setDivarConnection("unknown");
        }
      }
      if (!cancelled) timer = window.setTimeout(attempt, 15000);
    };
    void attempt();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── mutations ──
  const runM = useMutation({
    mutationFn: async () => {
      const runInput = {
        source, city, category,
        maxItems: Number(maxItems) || undefined,
        maxPages: Number(maxPages) || undefined,
        delayMs: Number(delayMs) || undefined,
        includeImages,
      };
      if (source === "sheypoor") {
        // Sheypoor-only: prefer the extension path so the Sheypoor session is
        // relayed (Sheypoor shows the full phone only to logged-in visitors);
        // fall back to the anonymous direct run when the bridge is unavailable.
        try {
          const intent = await api.post<{ intentId: string }>("/api/admin/lead-crawler/extension/intent", runInput);
          const response = await extensionMessage("RUN", { intentId: intent.intentId, needDivar: false });
          if (response.ok && response.result?.runId) return { id: response.result.runId };
        } catch { /* anonymous fallback below */ }
        const manifest = await api.post<CrawlRun>("/api/admin/lead-crawler", { action: "run", ...runInput });
        return { id: manifest.id };
      }
      const intent = await api.post<{ intentId: string }>("/api/admin/lead-crawler/extension/intent", runInput);
      const response = await extensionMessage("RUN", { intentId: intent.intentId, needDivar: true });
      if (!response.ok) throw new Error(response.error || "افزونه نتوانست خزیدن دیوار را آغاز کند.");
      return { id: response.result?.runId };
    },
    onSuccess: (m) => {
      toast.success(m.id ? `اجرای ${m.id} آغاز شد؛ پیشرفت در همین صفحه به‌روزرسانی می‌شود.` : "درخواست اجرا ارسال شد؛ وضعیت در همین صفحه به‌روزرسانی می‌شود.");
      void qc.invalidateQueries({ queryKey: ["lead-crawler-runs"] });
    },
    onError: (e) => toast.error(e.message),
  });

  const stopM = useMutation({
    mutationFn: (id: string) => api.post<CrawlRun>("/api/admin/lead-crawler", { action: "stop", id }),
    onSuccess: () => {
      toast.success("درخواست توقف ثبت شد؛ آگهی‌های جمع‌آوری‌شده تا همین لحظه در اکسل ذخیره می‌شوند.");
      void qc.invalidateQueries({ queryKey: ["lead-crawler-runs"] });
    },
    onError: (e) => toast.error(e.message),
  });

  // List-view phone repair: re-queue rows without a phone; the assist loop
  // below answers each one from THIS browser and the list/Excel refresh.
  const repairM = useMutation({
    mutationFn: (runId: string) =>
      api.post<{ created: number; alreadyOk: number; skipped: number }>(
        "/api/admin/lead-crawler/extension/contact-repair",
        { runId },
      ),
    onSuccess: (res, runId) => {
      if (res.created > 0) {
        setRepairRunId(runId);
        setRepairPending(res.created);
        toast.success(`${faNum(res.created)} آگهی برای دریافت شماره از مرورگر شما صف شد؛ این صفحه را باز نگه دارید.`);
      } else {
        toast.info("مورد جدیدی برای دریافت شماره پیدا نشد (شماره‌ها قبلا گرفته شده‌اند یا آگهی دیگر در دسترس نیست).");
      }
      void qc.invalidateQueries({ queryKey: ["lead-crawler-run", runId] });
    },
    onError: (e) => toast.error(e.message),
  });

  // Manual single-ad diagnostic — BROWSER-FIRST:
  // 1) The real contact_info_v2 request is issued from THIS browser (own
  //    session + own IP), exactly like normal browsing; the server-side call
  //    is answered 404 by Divar's edge for datacenter egress, so the browser
  //    path is the one that actually returns the number. The number(s) are
  //    displayed here on the operator's explicit request.
  // 2) If the browser path does not yield a phone, the server diagnostic runs
  //    for a precise privacy-safe classification (HTTP type, session, captcha).
  const diagM = useMutation({
    mutationFn: async (): Promise<DiagOutcome> => {
      const code = diagCode.trim();
      try {
        const browser = await extensionMessage("CONTACT_FETCH", { token: code, contactUuid: "" });
        if (browser.ok && (browser.result?.phones?.length ?? 0) > 0) {
          const phones = (browser.result?.phones ?? []) as string[];
          return {
            source: "browser",
            phones,
            diag: {
              adCode: code,
              postFound: true,
              contactActionAvailable: true,
              phonesFound: phones.length,
              phones,
              classification: "ok",
              messageFa: "شماره تماس دریافت شد (درخواست از مرورگر شما زده شد).",
              diagnostics: {
                httpStatus: browser.result?.httpStatus ?? null,
                responseType: browser.result?.responseType ?? null,
                errorCode: null,
                authRecognized: true,
                sessionExpired: false,
                captcha: false,
                contactActionAvailable: true,
                contract: "browser",
                restricted: false,
              },
            },
          };
        }
      } catch { /* bridge silent → server diagnostic below */ }
      const intent = await api.post<{ intentId: string }>("/api/admin/lead-crawler/extension/intent", {
        source: "divar",
        city: "tehran",
        category: "real-estate",
        adCode: code,
      });
      const response = await extensionMessage("RUN", { intentId: intent.intentId, needDivar: true });
      if (!response.ok) throw new Error(response.error || "افزونه پاسخ نداد؛ اتصال را بررسی کنید.");
      const diag = response.result?.diagnostic;
      if (!diag) throw new Error("پاسخ تشخیصی دریافت نشد؛ افزونه را در chrome://extensions با Reload بروزرسانی کنید (نسخه ۱.۳.۰).");
      return { source: "server", phones: (diag.phones ?? []) as string[], diag: { ...diag, phones: (diag.phones ?? []) as string[] } };
    },
    onSuccess: (o) => {
      setDiagResult(o);
      if (o.phones.length > 0) toast.success(o.diag.messageFa);
      else toast.error(o.diag.messageFa);
    },
    onError: (e) => toast.error(e.message),
  });

  // ── browser-assisted contact retrieval (runs + list repair) ──
  // The executor creates small contact tasks (kind=divar contact_info_v2,
  // kind=sheypoor ad page); this loop picks them up, issues each request from
  // THIS browser via the extension, and posts the answers back. The loop is
  // deliberately NOT gated on the connection badge state: it self-heals by
  // PINGing the bridge inside the tick, so a stale badge (extension reload,
  // page opened before the content script) can no longer silently disable
  // browser retrieval and push every number onto the blocked server path.
  // Repair tasks (kind=repair rows of a finished run) use the same loop.
  // Task dispatch helpers — every task request re-enables the bridge once if
  // the extension reports it is not enabled yet (the storage.session flag
  // resets on extension reload / browser restart, which previously made every
  // task bounce silently and left the list empty).
  const dispatchTaskMessage = async (
    type: "CONTACT_FETCH" | "SHEYPOOR_CONTACT_FETCH" | "TAB_SHEYPOOR_CONTACT",
    extra: Record<string, unknown>,
    timeoutMs = 12000,
  ) => {
    let response = await extensionMessage(type, extra, timeoutMs);
    if (!response.ok && typeof response.error === "string" && response.error.includes("ابتدا اتصال افزونه")) {
      try { await extensionMessage("CONNECT"); } catch { return response; }
      response = await extensionMessage(type, extra, timeoutMs);
    }
    return response;
  };
  // Sheypoor tasks run in a REAL hidden tab (Contact Tab Runner, extension
  // v1.3.0): the page renders fully with the logged-in session, the inline
  // revealer («…(نمایش کامل)» span) or the «اطلاعات تماس» control is clicked
  // when needed and the number is read from the DOM. The task link is
  // normalized first (relative /v/… paths and the apex host are rewritten to
  // https://www.sheypoor.com — both forms previously broke the runner) and a
  // numeric task token is the last-resort URL source.
  const dispatchSheypoorTask = (task: { link: string | null; token?: string }) => {
    const url = normalizeSheypoorAdUrl(task.link, task.token);
    if (!url) return Promise.resolve({ ok: true, result: { reason: "invalid_url", phones: [] } as { reason?: string; phones?: string[] }, error: undefined as string | undefined });
    return (async () => {
      try {
        const tabResponse = await dispatchTaskMessage("TAB_SHEYPOOR_CONTACT", { url }, 45000);
        if (!tabResponse.ok && typeof tabResponse.error === "string" && tabResponse.error.includes("نامعتبر")) {
          return await dispatchTaskMessage("SHEYPOOR_CONTACT_FETCH", { url });
        }
        return tabResponse;
      } catch {
        return await dispatchTaskMessage("SHEYPOOR_CONTACT_FETCH", { url });
      }
    })();
  };
  const [repairRunId, setRepairRunId] = useState<string | null>(null);
  const [repairPending, setRepairPending] = useState(0);
  // Persian operator notice shown above the runs list (extension/login hints).
  const [assistNotice, setAssistNotice] = useState<string | null>(null);
  useEffect(() => {
    connectionRef.current = divarConnection;
  }, [divarConnection]);
  const checkRef = useRef(checkDivarConnection);
  useEffect(() => {
    checkRef.current = checkDivarConnection;
  });
  const contactAssistActive = anyRunning || Boolean(repairRunId);
  useEffect(() => {
    if (!contactAssistActive) return;
    let cancelled = false;
    let timer: number | undefined;
    let lastConnectAttempt = 0;
    let pingFailures = 0;
    let sheypoorNoPhoneStreak = 0;
    const tick = async () => {
      try {
        // Self-heal: make sure the bridge is usable before dispatching.
        if (connectionRef.current !== "connected" && Date.now() - lastConnectAttempt > 20000) {
          lastConnectAttempt = Date.now();
          try {
            await checkRef.current("PING");
            pingFailures = 0;
          } catch {
            pingFailures += 1;
            if (pingFailures >= 2) {
              setAssistNotice("برای دریافت شماره‌ها این صفحه باید باز بماند و افزونه فعال باشد؛ در chrome://extensions افزونه را Reload و این صفحه را با Ctrl+Shift+R تازه‌سازی کنید.");
            }
          }
        }
        const targets: string[] = [];
        if (anyRunning && activeRun?.id) targets.push(activeRun.id);
        if (repairRunId) targets.push(repairRunId);
        for (const runId of [...new Set(targets)]) {
          if (cancelled) return;
          const data = await api.get<{
            tasks: { id: string; kind: "divar" | "sheypoor"; token: string; contactUuid: string; link: string | null }[];
            pending?: number;
          }>(
            `/api/admin/lead-crawler/extension/contact-tasks?runId=${encodeURIComponent(runId)}`,
          );
          if (runId === repairRunId) setRepairPending(data.pending ?? 0);
          for (const t of data.tasks ?? []) {
            if (cancelled) return;
            const response = t.kind === "sheypoor"
              ? await dispatchSheypoorTask(t)
              : await dispatchTaskMessage("CONTACT_FETCH", { token: t.token, contactUuid: t.contactUuid ?? "" });
            if (!response.ok) continue; // leave the task for its fallback/next claim
            const reason = (response.result?.reason as string) || "error";
            const phones = (response.result?.phones ?? []) as string[];
            if (reason === "busy") continue; // one tab at a time; retried on the next tick
            // Sheypoor repeatedly says "no number in this browser" — stop the
            // batch after 5 tries and tell the operator the likely cause.
            if (t.kind === "sheypoor") {
              if (phones.length > 0) sheypoorNoPhoneStreak = 0;
              else if (reason === "not_available" || reason.startsWith("error")) sheypoorNoPhoneStreak += 1;
              if (reason === "login_required") {
                setAssistNotice("شیپور می‌گوید برای نمایش شماره باید وارد حساب شوید؛ در همین مرورگر وارد حساب شیپور شوید، سپس دوباره «دریافت شماره‌های ناقص از مرورگر» را بزنید.");
                setRepairRunId(null);
                setRepairPending(0);
                return;
              }
              if (sheypoorNoPhoneStreak >= 5) {
                setAssistNotice("پس از ۵ تلاش، شماره‌ای از مرورگر شما دریافت نشد؛ احتمالاً پروفایل مرورگر به حساب شیپور وارد نیست یا این آگهی‌ها شماره تماس ندارند. در همین مرورگر وارد حساب شیپور شوید و دوباره تلاش کنید.");
                setRepairRunId(null);
                setRepairPending(0);
                return;
              }
            }
            await api.post("/api/admin/lead-crawler/extension/contact-results", {
              runId,
              results: [{
                id: t.id,
                token: t.token,
                phones,
                reason,
                // responseType: (response.result?.responseType as string) ?? null,
                // httpStatus: (response.result?.httpStatus as number) ?? null,
                responseType: ((response.result as Record<string, unknown> | undefined)?.responseType as string) ?? null,
                httpStatus: ((response.result as Record<string, unknown> | undefined)?.httpStatus as number) ?? null,
              }],
            });
            if (t.kind === "sheypoor" && phones.length > 0) {
              void qc.invalidateQueries({ queryKey: ["lead-crawler-run", runId] });
            }
          }
          // Repair finished when nothing is pending anymore.
          if (runId === repairRunId && (data.pending ?? 0) === 0 && (data.tasks ?? []).length === 0) {
            setRepairRunId(null);
            setRepairPending(0);
            void qc.invalidateQueries({ queryKey: ["lead-crawler-run", runId] });
            void qc.invalidateQueries({ queryKey: ["lead-crawler-runs"] });
          }
        }
      } catch { /* best-effort assist; server fallback covers failures */ }
      if (!cancelled) timer = window.setTimeout(tick, 2000);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactAssistActive, activeRun?.id, repairRunId, source, anyRunning]);

  // ── detail expansion ──
  const [expandedRun, setExpandedRun] = useState<string | null>(null);
  const detailQ = useQuery({
    queryKey: ["lead-crawler-run", expandedRun],
    queryFn: () => api.get<CrawlRunDetail>(`/api/admin/lead-crawler?run=${encodeURIComponent(expandedRun ?? "")}`),
    enabled: Boolean(expandedRun),
    refetchInterval: (query) => {
      if (query.state.data?.status === "running") return 4000;
      // While a phone repair is running on the expanded run, live-refresh so
      // retrieved numbers appear as they arrive.
      if (expandedRun && repairRunId === expandedRun) return 2500;
      return false;
    },
  });

  // Auto-repair: opening a finished run that still has phone-less rows starts
  // the browser repair batch automatically — the operator should not need to
  // press the manual button. One automatic attempt per run per page load; the
  // manual button stays as the fallback and can re-run the batch.
  const autoRepairTriedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!expandedRun || repairRunId === expandedRun || repairM.isPending) return;
    const detail = detailQ.data;
    if (!detail || detail.status === "running") return;
    const res = detail.result;
    if (!res || res.leads <= res.phonesOk) return;
    if (autoRepairTriedRef.current.has(expandedRun)) return;
    autoRepairTriedRef.current.add(expandedRun);
    repairM.mutate(expandedRun);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandedRun, detailQ.data, repairRunId, repairM.isPending]);

  const canRun = city.trim().length >= 2 && category.trim().length >= 2 && !anyRunning && !runM.isPending;

  return (
    <div className="space-y-5">
      {/* header */}
      <div className="rounded-2xl border bg-card p-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Radar className="h-5 w-5" />
          </span>
          <div>
            <h2 className="font-black text-base">خزنده سرنخ — دیوار و شیپور</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              شهر و دسته‌بندی را بدهید؛ عنوان، زمان ثبت، مشخصات پیش‌فرض، توضیحات، لینک و قیمت هر آگهی در فایل اکسل
              ذخیره می‌شود و عکس آگهی‌ها با کد منحصربه‌فرد هر آگهی در پوشه همان روز بایگانی می‌شود.
            </p>
          </div>
          <Button variant="ghost" size="sm" className="mr-auto" onClick={() => void runsQ.refetch()}>
            <RefreshCw className={cn("h-4 w-4", runsQ.isFetching && "animate-spin")} /> بروزرسانی
          </Button>
        </div>
      </div>

      {/* compliance notice */}
      <div className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-4 text-xs leading-6">
        <div className="flex items-center gap-2 font-bold text-amber-600 mb-1.5">
          <AlertTriangle className="h-4 w-4" /> چارچوب استفاده مجاز (مهم)
        </div>
        <ul className="list-disc pr-5 space-y-1 text-muted-foreground">
          <li>فقط داده‌های عمومی سایت‌ها خوانده می‌شود؛ نرخ درخواست‌ها محدود است (حداقل {faNum(400)} میلی‌ثانیه بین درخواست‌ها) و روی مسدودشدن (403/429) اجرا به‌صورت محترمانه متوقف می‌شود.</li>
          <li>هیچ مکانیزم دورزدن کپچا، احراز هویت یا محافظت ضدربات در این ابزار وجود ندارد و اضافه نخواهد شد.</li>
          <li>درخواست شماره دیوار با «نشست حساب خودتان» و از داخل همان مرورگر شما زده می‌شود (درخواست سروری توسط لبه دیوار مسدود می‌شود) و فقط برای آگهی‌هایی که خودتان می‌توانید باز کنید پاسخ می‌گیرد. شیپور شماره کامل را فقط به کاربر واردشده نشان می‌دهد؛ در همین مرورگر وارد حساب شیپور شوید.</li>
          <li>مسئولیت رعایت شرایط استفاده دیوار/شیپور، محدودیت نرخ و حقوق آگهی‌دهندگان (داده‌های شخصی) بر عهده کاربرِ پنل است؛ خروجی صرفاً برای تحقیق بازار و ارتباط تجاری متعارف استفاده شود.</li>
        </ul>
      </div>

      {/* form */}
      <div className="rounded-2xl border bg-card p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">منبع:</span>
          {(["both", "divar", "sheypoor"] as const).map((s) => (
            <button
              key={s}
              onClick={() => setSource(s)}
              className={cn(
                "rounded-xl border px-3.5 py-1.5 text-xs font-bold transition-colors",
                source === s ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"
              )}
            >
              {SOURCE_FA[s]}
            </button>
          ))}
        </div>

        <div className="grid md:grid-cols-2 gap-3">
          <div className="relative space-y-1">
            <label className="text-xs font-bold flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-primary" /> شهر (اسلاگ انگلیسی یا نام فارسی)
            </label>
            <Input
              value={city}
              onChange={(e) => { setCity(e.target.value); setCityQuery(e.target.value); }}
              placeholder="مثل: chalus یا چالوس یا tehran"
            />
            {cityHits.length > 0 && (
              <div className="absolute z-20 mt-1 w-full rounded-xl border bg-background shadow-lg p-1 max-h-48 overflow-y-auto">
                {cityHits.map((c) => (
                  <button
                    key={String(c.id)}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs hover:bg-muted"
                    onClick={() => { setCity(c.slug); setCityQuery(""); setCityHits([]); }}
                  >
                    <span className="font-bold">{c.name}</span>
                    <span className="text-muted-foreground">{c.slug} · id={faNum(String(c.id))}</span>
                  </button>
                ))}
              </div>
            )}
            <p className="text-[10px] text-muted-foreground">
              {source !== "sheypoor" ? "برای دیوار از جستجو استفاده کنید؛ " : ""}
              {source !== "divar" ? "اسلاگ انتخابی به‌عنوان مسیر شهر شیپور هم استفاده می‌شود (در بخش پیشرفته قابل تغییر)." : ""}
            </p>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold">دسته‌بندی آگهی</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="h-10 w-full rounded-xl border bg-background px-3 text-sm"
            >
              {(config?.categories ?? [{ value: "villa", label: "ویلا" }, { value: "real-estate", label: "همه املاک" }]).map((c) => (
                <option key={c.value} value={c.value}>{c.label} ({c.value})</option>
              ))}
            </select>
            <p className="text-[10px] text-muted-foreground">
              {category && config?.sheypoorAliases[category]
                ? `دسته شیپور به «${config.sheypoorAliases[category]}» ترجمه می‌شود.`
                : "دسته برای شیپور بدون ترجمه استفاده می‌شود؛ اسلاگ دقیق شیپور را از خود سایت ببینید."}
            </p>
          </div>
        </div>

        {source !== "sheypoor" && (
          <div className="rounded-2xl border bg-muted/20 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary"><ShieldCheck className="h-4 w-4" /></span>
              <div className="min-w-0">
                <div className="text-sm font-bold">اتصال امن حساب دیوار</div>
                <div className="text-[11px] text-muted-foreground">کوکی از افزونه خوانده می‌شود و به کد صفحه یا حافظه دائمی منتقل نمی‌شود.</div>
              </div>
              <Badge variant="outline" className={cn("mr-auto", divarConnection === "connected" ? "border-emerald-500/40 text-emerald-600" : "text-muted-foreground")}>
                {divarConnection === "connected" ? "نشست در مرورگر شناسایی شد" : divarConnection === "missing" ? "نیازمند ورود به دیوار" : divarConnection === "disabled" ? "اتصال غیرفعال است" : "وضعیت بررسی نشده"}
              </Badge>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void checkDivarConnection("CONNECT").then(() => toast.success("اتصال افزونه فعال شد.")).catch((e) => toast.error(e.message))}>
                <Plug className="h-3.5 w-3.5 ml-1" /> اتصال حساب دیوار
              </Button>
              <Button size="sm" variant="outline" onClick={() => void checkDivarConnection("PING").then(() => toast.success("وضعیت اتصال بررسی شد.")).catch((e) => toast.error(e.message))}>
                <RefreshCw className="h-3.5 w-3.5 ml-1" /> بررسی اتصال
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void checkDivarConnection("DISCONNECT").then(() => toast.success("استفاده افزونه از نشست غیرفعال شد.")).catch((e) => toast.error(e.message))}>
                <XCircle className="h-3.5 w-3.5 ml-1" /> قطع اتصال
              </Button>
              {divarLastChecked && <span className="self-center text-[10px] text-muted-foreground">آخرین بررسی: {faDateTime(divarLastChecked)}</span>}
              {divarSessionExpired ? (
                <span className="self-center rounded-lg border border-red-500/40 bg-red-500/10 px-2 py-1 text-[10px] font-bold text-red-600">نشست دیوار منقضی شده است</span>
              ) : divarSessionExpiresInSeconds != null ? (
                <span className="self-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[10px] font-bold text-emerald-600">
                  اعتبار نشست: حدود {faNum(Math.max(1, Math.round(divarSessionExpiresInSeconds / 60)))} دقیقه دیگر
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className={cn("font-bold", sheypoorSessionDetected ? "text-emerald-600" : "text-amber-600")}>
                نشست شیپور: {sheypoorSessionDetected ? "شناسایی شد" : "یافت نشد"}
              </span>
              {!sheypoorSessionDetected && (
                <span className="text-muted-foreground">برای نمایش شماره‌های شیپور، در همین مرورگر وارد حساب شیپور شوید و دوباره «بررسی اتصال» را بزنید.</span>
              )}
            </div>
            {!divarSessionDetected && <p className="text-[11px] text-amber-600">افزونه (نسخه ۱.۳.۰) را نصب کنید و در همین مرورگر وارد حساب دیوار شوید. وجود کوکی به‌تنهایی اعتبار نشست را تضمین نمی‌کند.</p>}
            {divarSessionDetected && divarSessionExpired && (
              <p className="text-[11px] font-bold text-red-600">نشست دیوار منقضی شده است؛ در مرورگر وارد حساب دیوار شوید، سپس «اتصال حساب دیوار» را دوباره بزنید.</p>
            )}
            <div className="rounded-xl border bg-background p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <Stethoscope className="h-3.5 w-3.5 text-primary" /> تشخیص دستی وضعیت تماس دیوار
              </div>
              <p className="text-[10px] leading-5 text-muted-foreground">
                کد یک آگهی را که در مرورگر خودتان می‌توانید باز کنید وارد کنید؛ درخواست واقعی به سرویس تماس دیوار از همین مرورگر زده می‌شود و در صورت موفقیت «شماره» نمایش داده می‌شود؛ در غیر این صورت نتیجه دقیق (کد HTTP، نوع پاسخ دیوار، وضعیت نشست و کپچا) گزارش می‌شود. هیچ کوکی ذخیره نمی‌شود.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={diagCode}
                  onChange={(e) => setDiagCode(e.target.value.trim())}
                  placeholder="کد آگهی، مثل: waIwDAHx"
                  className="h-9 w-44 font-mono text-xs"
                  dir="ltr"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={diagCode.trim().length < 4 || diagM.isPending}
                  onClick={() => diagM.mutate()}
                >
                  {diagM.isPending ? <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin" /> : <Stethoscope className="ml-1 h-3.5 w-3.5" />}
                  تشخیص وضعیت تماس
                </Button>
              </div>
              {diagResult && (
                <div className="space-y-1 rounded-lg border p-2.5 text-[11px]">
                  <div className={cn("font-bold", diagResult.phones.length > 0 ? "text-emerald-600" : "text-amber-600")}>
                    {diagResult.diag.messageFa}
                  </div>
                  {diagResult.phones.length > 0 && (
                    <div className="font-mono text-[13px] font-bold text-emerald-600" dir="ltr">
                      {diagResult.phones.join(" ، ")}
                    </div>
                  )}
                  <div className="text-[10px] text-muted-foreground">
                    {diagResult.source === "browser" ? "منبع پاسخ: مرورگر شما · " : "منبع پاسخ: سرور · "}
                    آگهی یافت شد: {diagResult.diag.postFound ? "بله" : "خیر"} · دکمه تماس: {diagResult.diag.contactActionAvailable == null ? "—" : diagResult.diag.contactActionAvailable ? "دارد" : "ندارد"}
                    {diagResult.diag.phonesFound > 0 ? ` · تعداد شماره: ${faNum(diagResult.diag.phonesFound)}` : ""}
                  </div>
                  {diagResult.diag.diagnostics && (
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground">
                      <span>HTTP: {diagResult.diag.diagnostics.httpStatus ?? "—"}</span>
                      <span>نوع پاسخ دیوار: {diagResult.diag.diagnostics.responseType ?? "—"}</span>
                      <span>نشست شناسایی شد: {diagResult.diag.diagnostics.authRecognized == null ? "نامشخص" : diagResult.diag.diagnostics.authRecognized ? "بله" : "خیر"}</span>
                      {diagResult.diag.diagnostics.captcha && <span className="text-amber-600">کپچا</span>}
                      {diagResult.diag.diagnostics.sessionExpired && <span className="text-red-600">نشست منقضی</span>}
                      {diagResult.diag.diagnostics.restricted && <span className="text-red-600">محدودیت دسترسی</span>}
                      <span>قرارداد: {diagResult.diag.diagnostics.contract ?? "—"}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
            <details className="text-[11px] text-muted-foreground">
              <summary className="cursor-pointer font-bold">راهنمای نصب افزونه Chrome</summary>
              <ol className="list-decimal pr-5 mt-2 space-y-1">
                <li>پوشه افزونه را از Repository دریافت کنید (نسخه ۱.۳.۰ یا جدیدتر).</li>
                <li>در <code>chrome://extensions</code> گزینه Developer mode را روشن کنید.</li>
                <li>روی Load unpacked بزنید و پوشه <code>extension/divar-session-bridge</code> را انتخاب کنید.</li>
                <li>به دیوار و شیپور وارد شوید و سپس «اتصال حساب دیوار» را بزنید.</li>
              </ol>
            </details>
          </div>
        )}

        {source !== "divar" && (
          <div className="rounded-2xl border bg-muted/20 p-3 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" /> نشست شیپور
              <Badge variant="outline" className={cn("text-[10px]", sheypoorSessionDetected ? "border-emerald-500/40 text-emerald-600" : "border-amber-500/40 text-amber-600")}>
                {sheypoorSessionDetected ? "شناسایی شد" : "یافت نشد"}
              </Badge>
            </div>
            <p className="text-[10px] leading-5 text-muted-foreground">
              شیپور شماره کامل را فقط به کاربران واردشده نمایش می‌دهد؛ در همین مرورگر وارد حساب شیپور شوید و اجرا را از همین صفحه آغاز کنید تا نشست به‌صورت امن استفاده شود (بدون ذخیره کوکی). بدون نشست، آگهی‌ها با شماره ماسک ثبت می‌شوند.
            </p>
            <div className="rounded-xl border bg-background p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <Stethoscope className="h-3.5 w-3.5 text-primary" /> تشخیص دستی تماس شیپور (تب مخفی)
              </div>
              <p className="text-[10px] leading-5 text-muted-foreground">
                لینک یک آگهی شیپور را که در مرورگر خودتان می‌توانید باز کنید وارد کنید؛ افزونه همان صفحه را در یک تب مخفی واقعی باز می‌کند، دکمه نمایش را می‌زند و شماره را می‌خواند. اگر شماره نیامد، دلیل دقیق همین‌جا نمایش داده می‌شود.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={sheypoorDiagInput}
                  onChange={(e) => setSheypoorDiagInput(e.target.value.trim())}
                  placeholder="مثل: https://www.sheypoor.com/v/…html یا فقط شناسه آگهی"
                  className="h-9 min-w-56 flex-1 font-mono text-xs"
                  dir="ltr"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={sheypoorDiagInput.trim().length < 3 || sheypoorDiagM.isPending}
                  onClick={() => sheypoorDiagM.mutate()}
                >
                  {sheypoorDiagM.isPending ? <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin" /> : <Stethoscope className="ml-1 h-3.5 w-3.5" />}
                  خواندن شماره از مرورگر
                </Button>
              </div>
              {sheypoorDiag && (
                <div className="space-y-1 rounded-lg border p-2.5 text-[11px]">
                  {sheypoorDiag.phones.length > 0 ? (
                    <>
                      <div className="font-bold text-emerald-600">شماره تماس این آگهی (خوانده‌شده از مرورگر شما):</div>
                      <div className="font-mono text-[13px] font-bold text-emerald-600" dir="ltr">
                        {sheypoorDiag.phones.join(" ، ")}
                      </div>
                    </>
                  ) : (
                    <div className="font-bold text-amber-600">شماره‌ای پیدا نشد — {sheypoorReasonFa(sheypoorDiag.reason)}</div>
                  )}
                  <div className="font-mono text-[10px] text-muted-foreground truncate" dir="ltr">{sheypoorDiag.url}</div>
                  <div className="text-[10px] text-muted-foreground">
                    اگر دلیل آن «ورود به حساب شیپور» است، در همین مرورگر وارد حساب شیپور شوید و دوباره امتحان کنید.
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* advanced */}
        <div>
          <button
            className="flex items-center gap-1 text-xs font-bold text-primary"
            onClick={() => setShowAdvanced((v) => !v)}
          >
            {showAdvanced ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            تنظیمات پیشرفته
          </button>
          {showAdvanced && (
            <div className="mt-3 grid md:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-muted-foreground">حداکثر آگهی از هر منبع ({faNum(1)}–{faNum(config?.limits.maxItems ?? 120)})</label>
                <Input value={maxItems} onChange={(e) => setMaxItems(e.target.value.replace(/[^\d]/g, ""))} />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-muted-foreground">حداکثر صفحات ({faNum(1)}–{faNum(config?.limits.maxPages ?? 15)})</label>
                <Input value={maxPages} onChange={(e) => setMaxPages(e.target.value.replace(/[^\d]/g, ""))} />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-muted-foreground">تأخیر بین درخواست‌ها (ms؛ حداقل {faNum(config?.limits.minDelayMs ?? 400)})</label>
                <Input value={delayMs} onChange={(e) => setDelayMs(e.target.value.replace(/[^\d]/g, ""))} />
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-xl border px-3 py-2">
                  <span className="text-xs font-bold">دانلود عکس‌ها</span>
                  <Switch checked={includeImages} onCheckedChange={setIncludeImages} />
                </div>

              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button disabled={!canRun} onClick={() => runM.mutate()} className="gap-2">
            {runM.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            شروع خزش
          </Button>
          {anyRunning && activeRun && (
            <Button variant="destructive" className="gap-2" disabled={stopM.isPending} onClick={() => stopM.mutate(activeRun.id)}>
              <Square className="h-4 w-4" /> توقف اجرای جاری
            </Button>
          )}
          <span className="text-[10px] text-muted-foreground">
            میانگین یک اجرای {faNum(40)} آگهی با تأخیر پیش‌فرض حدود {faNum(2)} تا {faNum(4)} دقیقه طول می‌کشد؛ برای دریافت شماره‌ها این صفحه را باز نگه دارید.
          </span>
        </div>
      </div>

      {/* active run progress */}
      {activeRun && (
        <div className="rounded-2xl border border-blue-500/40 bg-blue-500/5 p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
              اجرای {activeRun.id} — {PHASE_FA[activeRun.progress.phase] ?? activeRun.progress.phase}
            </span>
            <span className="text-muted-foreground">
              {faNum(activeRun.progress.processed)}/{faNum(activeRun.progress.total)} آگهی · عکس: {faNum(activeRun.progress.imagesSaved)}
            </span>
          </div>
          <Progress
            value={activeRun.progress.total > 0 ? Math.round((activeRun.progress.processed / activeRun.progress.total) * 100) : 5}
          />
        </div>
      )}

      {/* assist notice (extension / Sheypoor login guidance) */}
      {assistNotice && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
          <span className="flex-1 leading-6">{assistNotice}</span>
          <button
            type="button"
            aria-label="بستن"
            className="shrink-0 text-muted-foreground hover:text-foreground"
            onClick={() => setAssistNotice(null)}
          >
            <XCircle className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* runs list */}
      <div className="space-y-3">
        <h3 className="font-black text-sm">اجراهای اخیر</h3>
        {runsQ.isLoading && <Skeleton className="h-40 rounded-2xl" />}
        {!runsQ.isLoading && runs.length === 0 && (
          <div className="rounded-2xl border border-dashed p-8 text-center text-xs text-muted-foreground">
            هنوز اجرایی ثبت نشده است. فرم بالا را کامل کنید و «شروع خزش» را بزنید.
          </div>
        )}
        {runs.map((r) => (
          <RunCard
            key={r.id}
            run={r}
            expanded={expandedRun === r.id}
            onToggle={() => setExpandedRun(expandedRun === r.id ? null : r.id)}
            onStop={() => stopM.mutate(r.id)}
            stopPending={stopM.isPending}
            detail={expandedRun === r.id ? detailQ.data : undefined}
            detailLoading={expandedRun === r.id && detailQ.isFetching}
            detailError={expandedRun === r.id && detailQ.isError ? detailQ.error.message : undefined}
            onRepair={() => repairM.mutate(r.id)}
            repairDisabled={repairM.isPending}
            repairing={repairRunId === r.id}
            repairingLeft={repairRunId === r.id ? repairPending : null}
          />
        ))}
      </div>
    </div>
  );
}

// ─────────────────────── run card ───────────────────────

function RunCard({
  run, expanded, onToggle, onStop, stopPending, detail, detailLoading, detailError,
  onRepair, repairDisabled, repairing, repairingLeft,
}: {
  run: CrawlRun;
  expanded: boolean;
  onToggle: () => void;
  onStop: () => void;
  stopPending?: boolean;
  detail?: CrawlRunDetail;
  detailLoading?: boolean;
  detailError?: string;
  onRepair: () => void;
  repairDisabled?: boolean;
  repairing?: boolean;
  repairingLeft?: number | null;
}) {
  const res = run.result;
  const p = run.progress;
  return (
    <div className="rounded-2xl border bg-card overflow-hidden">
      <div className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={cn("text-[10px]", statusBadgeClass(run.status))}>
            {STATUS_FA[run.status] ?? run.status}
          </Badge>
          <span className="text-xs font-bold">{SOURCE_FA[run.params.source]}</span>
          <span className="text-xs text-muted-foreground">
            شهر: {run.params.divarCityName || run.params.city} · دسته: {run.params.category}
          </span>
          {run.params.divarCookieProvided && <Badge variant="outline" className="text-[10px] text-muted-foreground">با کوکی دیوار</Badge>}
          {run.params.sheypoorCookieProvided && <Badge variant="outline" className="text-[10px] text-muted-foreground">با نشست شیپور</Badge>}
          <span className="text-[10px] text-muted-foreground mr-auto">{faDateTime(run.requestedAt)}</span>
        </div>

        {run.status === "running" ? (
          <div className="mt-2 text-[11px] text-muted-foreground">
            {PHASE_FA[p.phase] ?? p.phase} — {faNum(p.processed)}/{faNum(p.total)} آگهی · عکس: {faNum(p.imagesSaved)}
          </div>
        ) : res ? (
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span>آگهی: <b className="text-foreground">{faNum(res.leads)}</b> (دیوار {faNum(res.perSource.divar)} · شیپور {faNum(res.perSource.sheypoor)})</span>
            <span>شماره تماس دریافت‌شده: <b className="text-foreground">{faNum(res.phonesOk)}</b></span>
            <span>عکس ذخیره‌شده: <b className="text-foreground">{faNum(res.imagesSaved)}</b></span>
            <span>پوشه روز: <b className="text-foreground font-mono">{run.dayDir}</b></span>
          </div>
        ) : null}

        {(run.error || res?.errors?.length) && (
          <div className="mt-2 rounded-xl bg-red-500/5 border border-red-500/30 p-2.5 text-[11px] text-red-600 space-y-1">
            {run.error && <div className="font-bold">{run.error}</div>}
            {(res?.errors ?? []).slice(0, 3).map((e, i) => <div key={i} className="truncate">• {e}</div>)}
            {(res?.errors?.length ?? 0) > 3 && <div className="text-muted-foreground">و {(res?.errors?.length ?? 0) - 3} مورد دیگر در لاگ خام…</div>}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {run.excelFile && (
            <a href={`/api/admin/lead-crawler/download?run=${encodeURIComponent(run.id)}&kind=excel`} download>
              <Button size="sm" variant="outline" className="gap-1.5 h-8 text-xs">
                <FileSpreadsheet className="h-3.5 w-3.5" /> دانلود اکسل
              </Button>
            </a>
          )}
          {run.jsonlFile && (
            <a href={`/api/admin/lead-crawler/download?run=${encodeURIComponent(run.id)}&kind=jsonl`} download>
              <Button size="sm" variant="ghost" className="gap-1.5 h-8 text-xs">
                <Download className="h-3.5 w-3.5" /> لاگ خام
              </Button>
            </a>
          )}
          <Button size="sm" variant="ghost" className="gap-1.5 h-8 text-xs" onClick={onToggle}>
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {expanded ? "بستن جزئیات" : "مشاهده آگهی‌ها"}
          </Button>
          {run.status !== "running" && res && res.leads > res.phonesOk && (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5 h-8 text-xs"
              disabled={repairDisabled || repairing}
              onClick={onRepair}
            >
              {repairing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Stethoscope className="h-3.5 w-3.5" />}
              {repairing
                ? (repairingLeft != null ? `در حال دریافت شماره‌ها… ${faNum(repairingLeft)} باقی‌مانده` : "در حال دریافت شماره‌ها…")
                : "دریافت شماره‌های ناقص از مرورگر"}
            </Button>
          )}
          {run.status === "running" && (
            <Button
              size="sm"
              variant="destructive"
              className="gap-1.5 h-8 text-xs"
              disabled={stopPending}
              onClick={onStop}
            >
              <Square className="h-3.5 w-3.5" /> توقف از کارت اجرا
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="border-t bg-muted/30 p-4">
          {detailLoading && <Skeleton className="h-32 rounded-xl" />}
          {!detailLoading && detailError && (
            <div className="rounded-xl bg-red-500/5 border border-red-500/30 p-2.5 text-[11px] text-red-600 text-center">
              خطا در دریافت جزئیات اجرا: {detailError}
            </div>
          )}
          {!detailLoading && !detailError && detail && detail.items.length === 0 && (
            <div className="text-xs text-muted-foreground text-center py-4">موردی ثبت نشده است.</div>
          )}
          {!detailLoading && detail && detail.items.length > 0 && (
            <div className="space-y-2">
              {detail.items.map((it) => (
                <div key={`${it.source}-${it.code}`} className="flex items-center gap-3 rounded-xl bg-background border p-2.5">
                  {it.imageFiles[0] ? (
                    <img
                      src={`/api/admin/lead-crawler/image?run=${encodeURIComponent(run.id)}&name=${encodeURIComponent(it.imageFiles[0])}`}
                      alt={it.title}
                      className="h-12 w-16 rounded-lg object-cover shrink-0 bg-muted"
                      loading="lazy"
                    />
                  ) : (
                    <span className="h-12 w-16 rounded-lg bg-muted flex items-center justify-center shrink-0">
                      <Images className="h-4 w-4 text-muted-foreground" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold line-clamp-1">{it.title || "(بدون عنوان)"}</div>
                    <div className="text-[10px] text-muted-foreground mt-0.5 line-clamp-1">
                      کد {it.code} · {it.city || it.district || "—"} · {it.postedAt || "—"} · قیمت: {typeof it.priceText === "number" ? faNum(it.priceText.toLocaleString("en-US")) : it.priceText || "—"}
                    </div>
                    <div className="text-[10px] mt-0.5">
                      {it.phones.length > 0 ? (
                        <span className="font-bold text-emerald-600" dir="ltr">{it.phones.join(" ، ")}</span>
                      ) : (
                        <span className="text-muted-foreground">تماس: {PHONE_STATUS_FA[it.phoneStatus] ?? it.phoneStatus}</span>
                      )}
                    </div>
                  </div>
                  {it.link && (
                    <a href={it.link} target="_blank" rel="noreferrer noopener" className="shrink-0 text-muted-foreground hover:text-primary">
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              ))}
              {detail.items.length >= 200 && (
                <div className="text-[10px] text-muted-foreground flex items-center gap-1">
                  <XCircle className="h-3 w-3" /> نمایش حداکثر {faNum(200)} ردیف؛ فهرست کامل در لاگ خام JSONL موجود است.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
