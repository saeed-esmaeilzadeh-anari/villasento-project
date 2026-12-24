"use client";

/** زیربخش «ارائه‌دهندگان پیام‌رسانی» — وضعیت واقعی کانال‌ها بدون افشای کلید. */

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/site/misc";
import { Webhook, KeyRound, ShieldAlert, CheckCircle2, XCircle } from "lucide-react";

type ProviderRow = { channel: string; provider: string; configured: boolean; label: string; hint: string };

const ENV_DOC: Record<string, string> = {
  SMS: "KAVENEGAR_API_KEY + KAVENEGAR_SENDER (متغیرهای محیطی سمت سرور)",
  TELEGRAM: "مرکز ربات‌ها (تنظیم توکن ربات تلگرام) — پیام فقط به چت‌های متصل‌شده",
  BALE: "مرکز ربات‌ها (تنظیم توکن ربات بله) — پیام فقط به چت‌های متصل‌شده",
  WHATSAPP: "WHATSAPP_CLOUD_TOKEN + WHATSAPP_CLOUD_PHONE_ID (Meta Cloud API رسمی)",
};

export function ProvidersSection() {
  const { data, isLoading } = useQuery({
    queryKey: ["marketing-providers"],
    queryFn: () => api.get<ProviderRow[]>("/api/admin/marketing?view=providers"),
  });

  if (isLoading) return <div className="grid gap-3 sm:grid-cols-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}</div>;
  if (!data || data.length === 0) return <EmptyState icon={<Webhook className="h-6 w-6" />} title="ارائه‌دهنده‌ای یافت نشد" />;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {data.map((p) => (
          <div key={p.channel} className="rounded-2xl border bg-card p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {p.configured ? <CheckCircle2 className="h-5 w-5 text-emerald-500" /> : <XCircle className="h-5 w-5 text-muted-foreground" />}
                <span className="text-sm font-bold">{p.label}</span>
              </div>
              <Badge variant={p.configured ? "default" : "secondary"}>{p.configured ? "پیکربندی‌شده" : "غیرفعال"}</Badge>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{p.hint}</p>
            <div className="mt-3 rounded-xl bg-muted/50 p-2.5 text-[11px] leading-5 text-muted-foreground">
              <span className="inline-flex items-center gap-1 font-bold"><KeyRound className="h-3 w-3" /> پیکربندی:</span> {ENV_DOC[p.channel] ?? "متغیرهای محیطی سمت سرور"}
              <div className="mt-1 inline-flex items-center gap-1"><ShieldAlert className="h-3 w-3" /> کلیدها هرگز در پاسخ‌های API یا رابط کاربری نمایش داده نمی‌شوند.</div>
            </div>
          </div>
        ))}
      </div>
      <div className="rounded-2xl border bg-card p-4 text-xs leading-6 text-muted-foreground">
        <b className="text-foreground">قرارداد صداقت ارسال:</b> اگر ارائه‌دهنده‌ای پیکربندی نشده باشد، پیام با وضعیت «SKIPPED / PROVIDER_UNCONFIGURED» ثبت می‌شود و هیچ‌گاه به‌عنوان «ارسال‌شده» جعل نمی‌گردد. تا وقتی کلید ارسال واقعی (در تنظیمات اتوماسیون) خاموش است، همه ارسال‌ها شبیه‌سازی DEMO با برچسب <code dir="ltr">DEMO_SIMULATION</code> هستند.
      </div>
    </div>
  );
}
