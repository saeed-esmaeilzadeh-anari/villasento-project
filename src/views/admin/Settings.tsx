"use client";

import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Save, Loader2 } from "lucide-react";
import { toast } from "sonner";

type SettingsMap = Record<string, string>;

const GROUPS: { title: string; keys: { key: string; label: string; type?: "text" | "textarea" | "number" | "bool" | "select"; ltr?: boolean; hint?: string; options?: { value: string; label: string }[] }[] }[] = [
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
      { key: "listing.requireApproval", label: "تأیید آگهی پیش از انتشار (true/false)", ltr: true, hint: "false = آگهی‌ها پس از ثبت بلافاصله منتشر می‌شوند" },
      { key: "listing.showPhone", label: "نمایش شماره تماس ثبت‌کننده (true/false)", ltr: true, hint: "false = شماره رسمی پشتیبانی به‌جای شماره مالک/مشاور نمایش داده می‌شود" },
      { key: "listing.featuredEnabled", label: "آگهی ویژه فعال (true/false)", ltr: true },
    ],
  },
  {
    title: "نقشه",
    keys: [
      {
        key: "map.provider",
        label: "سرویس‌دهنده نقشه",
        type: "select",
        hint: "اولویت تلاش برای بارگذاری کاشی‌های نقشه؛ در صورت خطا به‌صورت خودکار به گزینه بعدی برمی‌گردد و نقشه هرگز خاموش نمی‌ماند",
        options: [
          { value: "auto", label: "خودکار: OpenFreeMap، سپس نشان، سپس OSM" },
          { value: "openfreemap", label: "OpenFreeMap — بدون کلید، پیش‌فرض" },
          { value: "neshan", label: "نشان — نیاز به کلید وب در ردیف بعدی" },
          { value: "osm-raster", label: "OSM رستری — مناسب توسعه" },
        ],
      },
      { key: "map.neshanKey", label: "کلید وب نشان (Neshan Web Key) — اختیاری", ltr: true, hint: "فقط وقتی سرویس‌دهنده نشان است لازم است؛ کلید وب نشان کلید عمومی مرورگر است و در باندل ساختی جاسازی نمی‌شود" },
      { key: "map.lightStyleUrl", label: "استایل روشن (URL — خالی = پیش‌فرض OpenFreeMap)", ltr: true },
      { key: "map.darkStyleUrl", label: "استایل تیره (URL — خالی = پیش‌فرض OpenFreeMap)", ltr: true },
      { key: "map.rtlPluginUrl", label: "پلاگین RTL (URL — خالی = پیش‌فرض jsdelivr)", ltr: true },
      { key: "map.centerLat", label: "عرض جغرافیایی مرکز نقشه", ltr: true },
      { key: "map.centerLng", label: "طول جغرافیایی مرکز نقشه", ltr: true },
      { key: "map.zoom", label: "زوم پیش‌فرض", type: "number", ltr: true },
    ],
  },
  {
    title: "پیامک و ایمیل",
    keys: [
      { key: "sms.demoMode", label: "حالت نمایشی پیامک (true/false)", ltr: true, hint: "در حالت نمایشی، کد OTP فقط در لاگ سرور ثبت می‌شود و هرگز به مرورگر ارسال نمی‌شود" },
      { key: "sms.provider", label: "سرویس‌دهنده پیامک (kavenegar/smsir — خالی = غیرفعال)", ltr: true },
      { key: "sms.apiKey", label: "کلید API پیامک", ltr: true },
      { key: "email.smtpConfigured", label: "ایمیل SMTP فعال (true/false)", ltr: true },
    ],
  },
  {
    title: "اعلان‌ها",
    keys: [
      { key: "notify.adminNewListing", label: "اعلان آگهی جدید به مدیران (true/false)", ltr: true },
      { key: "notify.listingStatus", label: "اعلان تغییر وضعیت آگهی به مالک (true/false)", ltr: true },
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
      { key: "site.demoMode", label: "حالت نمایشی سایت (true/false)", ltr: true, hint: "با متغیر محیطی DEMO_MODE=true/false نیز کنترل می‌شود؛ در Production به‌صورت پیش‌فرض خاموش است" },
    ],
  },
];

export function SettingsSection() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["admin-settings"],
    queryFn: () => api.get<SettingsMap>("/api/admin/settings"),
  });
  const [values, setValues] = useState<SettingsMap | null>(null);
  const [busy, setBusy] = useState(false);

  // when fresh settings arrive and no local edits exist, adopt them
  if (data && values === null) setValues(data);
  const current: SettingsMap = values ?? data ?? {};

  const save = useMutation({
    mutationFn: (changed: SettingsMap) => api.post("/api/admin/settings", { action: "update", data: changed }),
    onSuccess: () => { toast.success("تنظیمات ذخیره شد"); setValues(null); qc.invalidateQueries({ queryKey: ["admin-settings"] }); qc.invalidateQueries({ queryKey: ["home"] }); },
    onError: (e) => toast.error((e as Error).message),
  });

  const dirty: SettingsMap = {};
  for (const [k, v] of Object.entries(current)) {
    if (data && data[k] !== v) dirty[k] = v;
  }

  if (isLoading) return <Skeleton className="h-64 rounded-2xl" />;

  return (
    <div className="space-y-4">
      {GROUPS.map((g) => (
        <div key={g.title} className="rounded-2xl border bg-card p-5">
          <h3 className="font-black text-sm mb-4">{g.title}</h3>
          <div className="grid md:grid-cols-2 gap-4">
            {g.keys.map((k) => (
              <div key={k.key} className="space-y-1.5">
                <Label htmlFor={`st-${k.key}`} className="text-xs">{k.label}</Label>
                {k.type === "textarea" ? (
                  <Textarea
                    id={`st-${k.key}`} rows={2} className="text-xs"
                    value={current[k.key] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [k.key]: e.target.value }))}
                  />
                ) : k.type === "select" ? (
                  <Select
                    value={current[k.key] || "auto"}
                    onValueChange={(val) => setValues((v) => ({ ...v, [k.key]: val }))}
                  >
                    <SelectTrigger id={`st-${k.key}`} className="text-xs w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(k.options ?? []).map((o) => (
                        <SelectItem key={o.value} value={o.value} className="text-xs">
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={`st-${k.key}`} className="text-xs"
                    type={k.type === "number" ? "number" : "text"}
                    dir={k.ltr ? "ltr" : "auto"}
                    value={current[k.key] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [k.key]: e.target.value }))}
                  />
                )}
                {k.hint && <p className="text-[10px] text-muted-foreground leading-4">{k.hint}</p>}
              </div>
            ))}
          </div>
        </div>
      ))}

      <div className="flex items-center gap-3 sticky bottom-4 rounded-2xl border bg-card/95 backdrop-blur p-3 shadow-lg">
        <Button disabled={busy || Object.keys(dirty).length === 0} onClick={() => { setBusy(true); save.mutate(dirty); setTimeout(() => setBusy(false), 800); }}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          ذخیره {Object.keys(dirty).length > 0 ? `(${Object.keys(dirty).length} تغییر)` : ""}
        </Button>
        <p className="text-[11px] text-muted-foreground">بدون کلید واقعی پیامک، سامانه در حالت نمایشی می‌ماند (بدون نمایش موفقیت ساختگی).</p>
      </div>
    </div>
  );
}
