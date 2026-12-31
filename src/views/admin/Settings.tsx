"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Save, Loader2, CreditCard, ShieldCheck, FlaskConical, Globe2, RefreshCw, AlertTriangle, RefreshCcw } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type SettingsMap = Record<string, string>;

type SettingField = {
  key: string;
  label: string;
  type?: "text" | "textarea" | "number" | "bool" | "select";
  ltr?: boolean;
  hint?: string;
  options?: { value: string; label: string }[];
};

const GROUPS: { title: string; keys: SettingField[] }[] = [
  {
    title: "عمومی و هویت برند",
    keys: [
      { key: "site.name", label: "نام سامانه" },
      { key: "site.nameEn", label: "نام لاتین", ltr: true },
      { key: "site.tagline", label: "شعار (تگ‌لاین)", type: "textarea" },
      { key: "site.supportPhone", label: "تلفن رسمی پشتیبانی", ltr: true, hint: "در هدر، فوتر، CTAها و صفحه تماس با لینک تماس (tel:) نمایش داده می‌شود" },
      { key: "site.email", label: "ایمیل", ltr: true },
      { key: "site.address", label: "نشانی" },
      { key: "site.workingHours", label: "ساعات کاری" },
    ],
  },
  {
    title: "سئو",
    keys: [
      { key: "seo.defaultTitle", label: "عنوان پیش‌فرض صفحات", hint: "خالی = عنوان استاندارد ویلاسنتو" },
      { key: "seo.defaultDescription", label: "توضیحات پیش‌فرض (Meta Description)", type: "textarea" },
      { key: "seo.keywords", label: "کلمات کلیدی (با کاما جدا کنید)", type: "textarea" },
      { key: "seo.googleVerification", label: "کد تأیید Google Search Console", ltr: true },
      { key: "seo.ogImage", label: "تصویر پیش‌فرض OG (مسیر یا URL)", ltr: true },
    ],
  },
  {
    title: "تماس و شبکه‌های اجتماعی",
    keys: [
      { key: "site.whatsapp", label: "واتس‌اپ (لینک کامل)", ltr: true, hint: "فقط در صورت داشتن شماره واقعی پر شود" },
      { key: "site.telegram", label: "تلگرام (لینک کامل)", ltr: true },
      { key: "site.instagram", label: "اینستاگرام (لینک کامل)", ltr: true },
    ],
  },
  {
    title: "آگهی‌ها",
    keys: [
      { key: "listing.validityDays", label: "مدت اعتبار آگهی (روز)", type: "number", ltr: true },
      { key: "listing.maxImages", label: "حداکثر تصویر هر آگهی", type: "number", ltr: true },
      { key: "listing.pageSize", label: "تعداد آگهی در هر صفحه جستجو", type: "number", ltr: true },
      // تنظیمات Boolean واقعی (در SETTING_DEFAULTS سرور موجود و قابل ویرایش) — مقدار نهایی با همان قالب string "true"/"false" ارسال می‌شود
      { key: "listing.requireApproval", label: "تأیید آگهی پیش از انتشار", type: "bool", hint: "خاموش = آگهی‌ها پس از ثبت بلافاصله منتشر می‌شوند" },
      { key: "listing.showPhone", label: "نمایش شماره تماس ثبت‌کننده", type: "bool", hint: "خاموش = شماره رسمی پشتیبانی به‌جای شماره مالک/مشاور نمایش داده می‌شود" },
      { key: "listing.featuredEnabled", label: "آگهی ویژه فعال", type: "bool" },
    ],
  },
  {
    title: "نقشه",
    keys: [
      {
        key: "map.activeProvider",
        label: "موتور نقشه فعال",
        type: "select",
        options: [
          { value: "maplibre", label: "MapLibre — OpenFreeMap (بدون کلید، پیش‌فرض)" },
          { value: "neshan", label: "نشان — Neshan (نیازمند کلید وب)" },
        ],
        hint: "موتور اول نقشه‌های سایت (جستجو، آگهی‌ها و اقامتگاه‌ها) را تعیین می‌کند؛ اگر موتور انتخابی در دسترس نباشد، به‌صورت خودکار به موتور بعدی برمی‌گردد",
      },
      {
        key: "map.neshanKey",
        label: "کلید وب نشان (Neshan Web Key)",
        ltr: true,
        hint: "برای فعال بودن موتور نشان الزامی است؛ اگر خالی باشد حتی با انتخاب نشان، نقشه به‌صورت خودکار روی OpenFreeMap اجرا می‌شود",
      },
      { key: "map.centerLat", label: "عرض جغرافیایی مرکز نقشه", ltr: true },
      { key: "map.centerLng", label: "طول جغرافیایی مرکز نقشه", ltr: true },
      { key: "map.zoom", label: "زوم پیش‌فرض", type: "number", ltr: true },
    ],
  },
  {
    title: "پیامک و ایمیل",
    keys: [
      { key: "sms.demoMode", label: "حالت نمایشی پیامک", type: "bool", hint: "در حالت نمایشی، کد OTP فقط در لاگ سرور ثبت می‌شود و هرگز به مرورگر ارسال نمی‌شود" },
      { key: "sms.provider", label: "سرویس‌دهنده پیامک (kavenegar/smsir — خالی = غیرفعال)", ltr: true },
      { key: "sms.apiKey", label: "کلید API پیامک", ltr: true },
      // «email.smtpConfigured» از فهرست حذف شد: این کلید در SETTING_DEFAULTS سرور وجود ندارد،
      // از API برگردانده نمی‌شود و ذخیره آن به‌صورت بی‌صدا رد می‌شود — کنترل نمایشی فریب‌دهنده بود.
    ],
  },
  {
    title: "اعلان‌ها",
    keys: [
      { key: "notify.adminNewListing", label: "اعلان آگهی جدید به مدیران", type: "bool" },
      { key: "notify.listingStatus", label: "اعلان تغییر وضعیت آگهی به مالک", type: "bool" },
    ],
  },
  {
    title: "امنیت",
    keys: [
      { key: "security.sessionMaxAgeDays", label: "طول عمر نشست (روز)", type: "number", ltr: true },
      { key: "security.passwordMinLength", label: "حداقل طول رمز عبور", type: "number", ltr: true },
    ],
  },
  {
    title: "آپلود",
    keys: [
      { key: "upload.maxSizeMB", label: "حداکثر حجم تصویر (مگابایت)", type: "number", ltr: true },
      { key: "upload.videoMaxSizeMB", label: "حداکثر حجم ویدیو (مگابایت)", type: "number", ltr: true },
    ],
  },
  {
    title: "حالت نمایشی (Demo)",
    keys: [
      { key: "site.demoMode", label: "حالت نمایشی سایت", type: "bool", hint: "با متغیر محیطی DEMO_MODE=true/false نیز کنترل می‌شود؛ در Production به‌صورت پیش‌فرض خاموش است" },
    ],
  },
];


type GatewaySettings = {
  enabled: boolean; mode: "sandbox" | "production";
  sandboxConfigured: boolean; productionConfigured: boolean; activeMerchantMasked: string;
  apiBaseUrl: string; paymentBaseUrl: string; callbackBaseUrl: string;
  timeoutSeconds: number; minimumAmount: number; maximumAmount: number;
  updatedAt: string; encryptionReady: boolean; productionRuntime: boolean; sandboxAllowed: boolean;
};

function PaymentGatewaySettingsCard() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["admin-payment-gateway"],
    queryFn: () => api.get<GatewaySettings>("/api/admin/payment-gateway"),
  });
  const { data, isLoading, refetch } = query;
  const [mode, setMode] = useState<"sandbox" | "production">("sandbox");
  const [enabled, setEnabled] = useState(true);
  const [sandboxMerchantId, setSandboxMerchantId] = useState("");
  const [productionMerchantId, setProductionMerchantId] = useState("");
  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [paymentBaseUrl, setPaymentBaseUrl] = useState("");
  const [callbackBaseUrl, setCallbackBaseUrl] = useState("");
  const [timeoutSeconds, setTimeoutSeconds] = useState("15");
  const [minimumAmount, setMinimumAmount] = useState("10000");
  const [maximumAmount, setMaximumAmount] = useState("100000000");
  const [tested, setTested] = useState<string | null>(null);
  const [confirmProduction, setConfirmProduction] = useState(false);
  useEffect(() => {
    if (!data) return;
    setMode(data.mode); setEnabled(data.enabled);
    setApiBaseUrl(data.apiBaseUrl); setPaymentBaseUrl(data.paymentBaseUrl);
    setCallbackBaseUrl(data.callbackBaseUrl);
    setTimeoutSeconds(String(data.timeoutSeconds));
    setMinimumAmount(String(data.minimumAmount)); setMaximumAmount(String(data.maximumAmount));
  }, [data]);
  const save = useMutation({
    mutationFn: () => api.post<GatewaySettings>("/api/admin/payment-gateway", {
      action: "save", mode, enabled,
      ...(sandboxMerchantId.trim() ? { sandboxMerchantId: sandboxMerchantId.trim() } : {}),
      ...(productionMerchantId.trim() ? { productionMerchantId: productionMerchantId.trim() } : {}),
      apiBaseUrl, paymentBaseUrl, callbackBaseUrl,
      timeoutSeconds: Number(timeoutSeconds), minimumAmount: Number(minimumAmount), maximumAmount: Number(maximumAmount),
    }),
    onSuccess: () => { toast.success("تنظیمات امن درگاه ذخیره شد"); setSandboxMerchantId(""); setProductionMerchantId(""); setTested(null); setConfirmProduction(false); qc.invalidateQueries({ queryKey: ["admin-payment-gateway"] }); },
    onError: (e) => toast.error((e as Error).message),
  });
  const test = useMutation({
    mutationFn: () => api.post<{success:boolean;message:string}>("/api/admin/payment-gateway", { action: "test" }),
    onSuccess: (r) => { setTested(r.message); if (r.success) toast.success(r.message); else toast.warning(r.message); },
    onError: (e) => toast.error((e as Error).message),
  });
  const blockedSandbox = Boolean(data && !data.sandboxAllowed && mode === "sandbox" && enabled);
  return (
    <section className="overflow-hidden rounded-3xl border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/30 p-5">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-primary/10 text-primary"><CreditCard className="h-5 w-5" /></span>
          <div><h3 className="font-black">مدیریت درگاه پرداخت زرین‌پال</h3><p className="mt-1 text-xs text-muted-foreground">پیکربندی متمرکز، رمزگذاری‌شده و سمت سرور</p></div>
        </div>
        <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${mode === "sandbox" ? "bg-amber-500/10 text-amber-700" : "bg-emerald-500/10 text-emerald-700"}`}>{mode === "sandbox" ? "محیط آزمایشی" : "محیط واقعی"}</span>
      </div>
      {isLoading ? <div className="p-5"><Skeleton className="h-36 rounded-2xl" /></div> : (
        <div className="space-y-5 p-5">
          <div className="grid gap-3 md:grid-cols-2">
            <button type="button" onClick={() => { setMode("sandbox"); setTested(null); }} className={`rounded-2xl border p-4 text-right transition ${mode === "sandbox" ? "border-amber-500 bg-amber-500/5 ring-1 ring-amber-500/30" : "hover:bg-muted/50"}`}>
              <div className="mb-2 flex items-center gap-2 font-black"><FlaskConical className="h-4 w-4" /> Sandbox · آزمایشی</div>
              <p className="text-xs leading-6 text-muted-foreground">برای توسعه و تست درگاه؛ تراکنش‌ها نباید اثر مالی واقعی داشته باشند.</p>
              <p className="mt-2 text-[11px] font-bold">{data?.sandboxConfigured ? "شناسه پذیرنده ثبت شده" : "شناسه پذیرنده ثبت نشده"}</p>
            </button>
            <button type="button" onClick={() => { setMode("production"); setTested(null); }} className={`rounded-2xl border p-4 text-right transition ${mode === "production" ? "border-emerald-600 bg-emerald-500/5 ring-1 ring-emerald-600/30" : "hover:bg-muted/50"}`}>
              <div className="mb-2 flex items-center gap-2 font-black"><Globe2 className="h-4 w-4" /> Production · واقعی</div>
              <p className="text-xs leading-6 text-muted-foreground">پرداخت واقعی کاربران؛ فقط پس از تکمیل پذیرندگی و بررسی عملیاتی فعال شود.</p>
              <p className="mt-2 text-[11px] font-bold">{data?.productionConfigured ? "شناسه پذیرنده ثبت شده" : "شناسه پذیرنده ثبت نشده"}</p>
            </button>
          </div>
          {blockedSandbox && <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs leading-6 text-destructive">Sandbox در این محیط مجاز نیست. برای میزبانی آزمایشی، Staging مستقل با PAYMENT_RUNTIME_ENV=staging، PAYMENT_ALLOW_SANDBOX_IN_STAGING=true و PAYMENT_STAGING_HOST دقیقاً برابر دامنه Callback تنظیم کنید.</div>}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/40 p-3">
            <div><p className="text-sm font-bold">وضعیت درگاه</p><p className="text-[11px] text-muted-foreground">درگاه غیرفعال، درخواست پرداخت جدید نمی‌پذیرد.</p></div>
            <Switch checked={enabled} onCheckedChange={(v) => setEnabled(v)} aria-label="وضعیت درگاه پرداخت" />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5"><Label>شناسه پذیرنده Sandbox</Label><Input dir="ltr" type="password" autoComplete="new-password" placeholder={data?.sandboxConfigured ? "برای حفظ امنیت، مقدار ذخیره‌شده مخفی است" : "Merchant ID آزمایشی"} value={sandboxMerchantId} onChange={e => setSandboxMerchantId(e.target.value)} /><p className="text-[10px] text-muted-foreground">برای تغییر شناسه، مقدار جدید را وارد کنید؛ مقدار فعلی به مرورگر ارسال نمی‌شود.</p></div>
            <div className="space-y-1.5"><Label>شناسه پذیرنده Production</Label><Input dir="ltr" type="password" autoComplete="new-password" placeholder={data?.productionConfigured ? "برای حفظ امنیت، مقدار ذخیره‌شده مخفی است" : "Merchant ID واقعی"} value={productionMerchantId} onChange={e => setProductionMerchantId(e.target.value)} /><p className="text-[10px] text-muted-foreground">کلید واقعی فقط روی سرور ذخیره و رمزگذاری می‌شود.</p></div>
            <div className="space-y-1.5"><Label>نشانی API (اختیاری)</Label><Input dir="ltr" placeholder="خالی = آدرس استاندارد محیط انتخاب‌شده" value={apiBaseUrl} onChange={e => setApiBaseUrl(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>نشانی انتقال به درگاه (اختیاری)</Label><Input dir="ltr" placeholder="خالی = آدرس استاندارد محیط انتخاب‌شده" value={paymentBaseUrl} onChange={e => setPaymentBaseUrl(e.target.value)} /></div>
            <div className="space-y-1.5 md:col-span-2"><Label>دامنه بازگشت پرداخت</Label><Input dir="ltr" placeholder="https://www.vilasento.ir" value={callbackBaseUrl} onChange={e => setCallbackBaseUrl(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>مهلت ارتباط (ثانیه)</Label><Input type="number" min="5" max="60" dir="ltr" value={timeoutSeconds} onChange={e => setTimeoutSeconds(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>حداقل شارژ کیف پول (تومان)</Label><Input type="number" dir="ltr" value={minimumAmount} onChange={e => setMinimumAmount(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>حداکثر مبلغ پرداخت (تومان)</Label><Input type="number" dir="ltr" value={maximumAmount} onChange={e => setMaximumAmount(e.target.value)} /></div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            <Button disabled={save.isPending || blockedSandbox || !data?.encryptionReady} onClick={() => {
              if (mode === "production") setConfirmProduction(true);
              else save.mutate();
            }}><Save className="ml-2 h-4 w-4" />{save.isPending ? "در حال ذخیره..." : "ذخیره تنظیمات درگاه"}</Button>
            <Button type="button" variant="outline" disabled={test.isPending} onClick={() => test.mutate()}><ShieldCheck className="ml-2 h-4 w-4" />{test.isPending ? "بررسی..." : "بررسی پیکربندی"}</Button>
            <Button type="button" variant="ghost" onClick={() => { setSandboxMerchantId(""); setProductionMerchantId(""); refetch(); }}><RefreshCw className="ml-2 h-4 w-4" />بازیابی</Button>
          </div>
          {!data?.encryptionReady && <p className="text-xs text-destructive">برای ذخیره امن شناسه‌ها، متغیر PAYMENT_CONFIG_ENCRYPTION_KEY با حداقل ۳۲ کاراکتر (یا AUTH_SECRET معتبر) باید در محیط سرور تنظیم شود.</p>}
          {tested && <p className="rounded-xl bg-muted p-3 text-xs leading-6">{tested}</p>}
          <div className="flex items-start gap-2 rounded-xl border p-3 text-[11px] leading-6 text-muted-foreground"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span>شناسه‌ها به‌صورت رمزگذاری‌شده در دیتابیس نگهداری می‌شوند و مقدار خام آن‌ها در API تنظیمات یا رابط کاربری بازگردانده نمی‌شود. «بررسی پیکربندی» هیچ پرداخت واقعی یا آزمایشی ایجاد نمی‌کند.</span></div>
        </div>
      )}

      {/* تأیید فعال‌سازی Production با AlertDialog استاندارد */}
      <AlertDialog open={confirmProduction} onOpenChange={(v) => !v && setConfirmProduction(false)}>
        <AlertDialogContent dir="rtl" className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" /> فعال‌سازی محیط واقعی</AlertDialogTitle>
            <AlertDialogDescription>
              با فعال‌سازی Production، پرداخت واقعی کاربران انجام می‌شود. از صحت Merchant ID و نشانی بازگشت HTTPS مطمئن هستید؟
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>انصراف</AlertDialogCancel>
            <AlertDialogAction
              disabled={save.isPending}
              onClick={(e) => { e.preventDefault(); save.mutate(); }}
            >
              {save.isPending ? "در حال ذخیره…" : "تأیید و ذخیره"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

export function SettingsSection() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["admin-settings"],
    queryFn: () => api.get<SettingsMap>("/api/admin/settings"),
  });
  const { data, isLoading, isError } = query;
  const queryError = query.isError && query.error instanceof Error ? query.error.message : "خطای نامشخص در دریافت تنظیمات";

  // D3: مقادیر ویرایش‌شده (draft) از مقادیر معتبر سرور (base) تفکیک شده‌اند.
  // وقتی داده تازه از سرور می‌رسد: کلیدهای دست‌نخورده از سرور دنبال می‌شوند و
  // کلیدهای dirty کاربر بی‌صدا از بین نمی‌روند.
  const [values, setValues] = useState<SettingsMap | null>(null);
  const baseRef = useRef<SettingsMap | null>(null);

  useEffect(() => {
    if (!data) return;
    const base = baseRef.current;
    setValues((current) => {
      if (current === null) return { ...data };
      const merged: SettingsMap = { ...current };
      for (const [k, serverValue] of Object.entries(data)) {
        const untouched = merged[k] === undefined || merged[k] === base?.[k];
        if (untouched) merged[k] = serverValue;
      }
      for (const k of Object.keys(merged)) {
        if (!(k in data) && merged[k] === base?.[k]) delete merged[k];
      }
      return merged;
    });
    baseRef.current = data;
  }, [data]);

  const current: SettingsMap = values ?? data ?? {};

  const save = useMutation({
    mutationFn: (changed: SettingsMap) => api.post("/api/admin/settings", { action: "update", data: changed }),
    onSuccess: () => { toast.success("تنظیمات ذخیره شد"); qc.invalidateQueries({ queryKey: ["admin-settings"] }); qc.invalidateQueries({ queryKey: ["home"] }); },
    onError: (e) => toast.error((e as Error).message),
  });

  const dirty: SettingsMap = {};
  for (const [k, v] of Object.entries(current)) {
    if (data && data[k] !== v) dirty[k] = v;
  }

  const updateValue = (key: string, value: string) => {
    setValues((v) => ({ ...(v ?? {}), [key]: value }));
  };

  return (
    <div className="space-y-4">
      {isError ? (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4" role="alert">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">دریافت تنظیمات سامانه ناموفق بود</p>
              <p className="mt-1 text-xs leading-6 text-muted-foreground">{queryError}</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>
              <RefreshCcw className={cn("h-3.5 w-3.5", query.isFetching && "animate-spin")} /> تلاش مجدد
            </Button>
          </div>
        </div>
      ) : isLoading ? (
        <div className="space-y-4">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-48 rounded-2xl" />)}</div>
      ) : (
        GROUPS.map((g) => (
          <div key={g.title} className="rounded-2xl border bg-card p-5">
            <h3 className="font-black text-sm mb-4">{g.title}</h3>
            <div className="grid md:grid-cols-2 gap-4">
              {g.keys.map((k) => (
                <div key={k.key} className="space-y-1.5">
                  {k.type === "bool" ? (
                    <div className="flex items-center justify-between gap-3 rounded-xl border bg-background/50 px-3 py-2.5">
                      <div className="min-w-0">
                        <Label htmlFor={`st-${k.key}`} className="text-xs">{k.label}</Label>
                        {k.hint && <p className="mt-0.5 text-[10px] text-muted-foreground leading-4">{k.hint}</p>}
                      </div>
                      <Switch
                        id={`st-${k.key}`}
                        checked={current[k.key] === "true"}
                        onCheckedChange={(checked) => updateValue(k.key, checked ? "true" : "false")}
                        aria-label={k.label}
                      />
                    </div>
                  ) : (
                    <>
                      <Label htmlFor={`st-${k.key}`} className="text-xs">{k.label}</Label>
                      {k.type === "textarea" ? (
                        <Textarea
                          id={`st-${k.key}`} rows={2} className="text-xs"
                          value={current[k.key] ?? ""}
                          onChange={(e) => updateValue(k.key, e.target.value)}
                        />
                      ) : k.type === "select" ? (
                        <Select
                          value={current[k.key] ?? ""}
                          onValueChange={(v) => updateValue(k.key, v)}
                        >
                          <SelectTrigger id={`st-${k.key}`} className="text-xs w-full">
                            <SelectValue placeholder={k.label} />
                          </SelectTrigger>
                          <SelectContent>
                            {k.options?.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          id={`st-${k.key}`} className="text-xs"
                          type={k.type === "number" ? "number" : "text"}
                          dir={k.ltr ? "ltr" : "auto"}
                          value={current[k.key] ?? ""}
                          onChange={(e) => updateValue(k.key, e.target.value)}
                        />
                      )}
                      {k.hint && <p className="text-[10px] text-muted-foreground leading-4">{k.hint}</p>}
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))
      )}

      {/* D2: وضعیت دکمه مستقیماً از save.isPending — بدون setTimeout */}
      <div className="flex items-center gap-3 sticky bottom-4 rounded-2xl border bg-card/95 backdrop-blur p-3 shadow-lg">
        <Button disabled={save.isPending || Object.keys(dirty).length === 0} onClick={() => save.mutate(dirty)}>
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {save.isPending ? "در حال ذخیره…" : `ذخیره ${Object.keys(dirty).length > 0 ? `(${Object.keys(dirty).length} تغییر)` : ""}`}
        </Button>
        {save.isError && (
          <p className="text-xs font-bold text-destructive" role="alert">
            ذخیره ناموفق بود: {save.error instanceof Error ? save.error.message : "خطای نامشخص"}
          </p>
        )}
        <p className="text-[11px] text-muted-foreground mr-auto">بدون کلید واقعی پیامک، سامانه در حالت نمایشی می‌ماند (بدون نمایش موفقیت ساختگی).</p>
      </div>
    </div>
  );
}
