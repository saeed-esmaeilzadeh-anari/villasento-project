import type { Metadata } from "next";
import { faNum, faDate } from "@/lib/fa";
import { cn } from "@/lib/utils";
import {
  ShieldCheck, ShieldAlert, Lock, LayoutDashboard, ListChecks, Users, Briefcase,
  CalendarClock, MessagesSquare, Headset, Newspaper, Settings, ScrollText, Download,
  Eye, PlusCircle, MapPin, Activity, TrendingUp, Phone, UserPlus,
} from "lucide-react";

/**
 * پیش‌نمایش امن پنل مدیریت — /demo/admin
 * -------------------------------------------------------------
 * کامپوننت سرور، کاملاً ایستا و فقط‌خواندنی:
 *   - به دیتابیس یا API واقعی متصل نیست و هیچ دادهٔ واقعی نمایش نمی‌دهد
 *   - همهٔ اعداد، نام‌ها و آگهی‌ها «دادهٔ نمونه» هستند
 *   - هیچ دکمه یا فرم عملیاتی وجود ندارد (همه چیز متن ایستا است)
 *   - از فهرست شدن در موتورهای جستجو خارج است (noindex)
 */

export const metadata: Metadata = {
  title: { absolute: "پیش‌نمایش امن پنل مدیریت | دموی ویلاسنتو" },
  description: "پیش‌نمایش فقط‌خواندنی داشبورد مدیریت ویلاسنتو با دادهٔ نمونه.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/demo/admin" },
};

/** بخش‌های پنل مدیریت واقعی — فقط برای نمایش ساختار (غیرفعال در دمو) */
const SECTIONS = [
  { key: "dashboard", label: "داشبورد", icon: LayoutDashboard },
  { key: "listings", label: "مدیریت آگهی‌ها", icon: ListChecks },
  { key: "trust", label: "اعتبارسنجی و ریسک", icon: ShieldCheck },
  { key: "users", label: "کاربران", icon: Users },
  { key: "agents", label: "مشاوران", icon: Briefcase },
  { key: "requests", label: "درخواست‌ها و پیام‌ها", icon: CalendarClock },
  { key: "support", label: "پشتیبانی آنلاین", icon: Headset },
  { key: "cms", label: "مدیریت محتوا", icon: Newspaper },
  { key: "regions", label: "مناطق جغرافیایی", icon: MapPin },
  { key: "seo-autopilot", label: "دستیار هوشمند سئو", icon: Activity },
  { key: "growth", label: "رشد هوشمند ویلاسنتو", icon: TrendingUp },
  { key: "comms", label: "ارتباطات و ربات‌ها", icon: MessagesSquare },
  { key: "settings", label: "تنظیمات سامانه", icon: Settings },
  { key: "audit", label: "لاگ فعالیت‌ها", icon: ScrollText },
];

/** KPI داشبورد — عناوین واقعی، اعداد نمونه */
const KPIS = [
  { title: "کل املاک", value: 128, icon: ListChecks, tone: "primary" },
  { title: "منتشرشده", value: 96, icon: Eye, tone: "" },
  { title: "در انتظار تأیید", value: 7, icon: PlusCircle, tone: "warning", hint: "نیازمند بررسی" },
  { title: "ردشده", value: 3, icon: ListChecks, tone: "danger" },
  { title: "منقضی‌شده", value: 5, icon: ListChecks, tone: "" },
  { title: "کاربران", value: 240, icon: Users, tone: "", hint: "۱۸ کاربر جدید این ماه" },
  { title: "مشاوران", value: 12, icon: Briefcase, tone: "", hint: "۶ مالک" },
  { title: "درخواست بازدید", value: 34, icon: CalendarClock, tone: "warning", hint: "۹ جدید" },
  { title: "پیام‌های جدید", value: 5, icon: MessagesSquare, tone: "warning" },
  { title: "گزارش آگهی باز", value: 2, icon: ScrollText, tone: "danger" },
  { title: "مجموع بازدید آگهی‌ها", value: 12400, icon: Eye, tone: "", hint: "۸۹۰ این ماه" },
  { title: "آگهی‌های این ماه", value: 21, icon: PlusCircle, tone: "" },
  { title: "کلیک تماس (کل)", value: 3100, icon: Phone, tone: "", hint: "۲۱۰ این ماه" },
  { title: "در انتظار اعتبارسنجی", value: 4, icon: ShieldCheck, tone: "warning", hint: "بخش اعتبارسنجی و ریسک" },
];

const TONE_CLASSES: Record<string, string> = {
  primary: "text-primary bg-primary/10",
  warning: "text-amber-600 bg-amber-100",
  danger: "text-red-600 bg-red-100",
  "": "text-muted-foreground bg-muted",
};

const STATUS_BARS = [
  { label: "منتشرشده", pct: 75, cls: "bg-emerald-500" },
  { label: "در انتظار تأیید", pct: 6, cls: "bg-amber-500" },
  { label: "پیش‌نویس", pct: 5, cls: "bg-stone-400" },
  { label: "منقضی‌شده", pct: 4, cls: "bg-orange-400" },
  { label: "بایگانی", pct: 8, cls: "bg-stone-300" },
  { label: "ردشده", pct: 2, cls: "bg-red-400" },
];

/** آگهی‌های نمونه — کاملاً فرضی */
const SAMPLE_LISTINGS = [
  { title: "ویلا دوبلکس ساحلی با استخر", code: "VS-1404-0217", city: "کلارآباد", status: "منتشرشده", cls: "bg-emerald-100 text-emerald-800 border-emerald-200", date: "2026-11-28", host: "م****ی — ۰۹۱****۴۲" },
  { title: "باغ‌ویلای دوخوابه در جنگل", code: "VS-1404-0216", city: "تنکابن", status: "در انتظار تأیید", cls: "bg-amber-100 text-amber-800 border-amber-200", date: "2026-11-27", host: "ک****ا — ۰۹۱****۳۷" },
  { title: "باغ ۱۰۰۰ متری با بار و آب", code: "VS-1404-0215", city: "نوشهر", status: "منتشرشده", cls: "bg-emerald-100 text-emerald-800 border-emerald-200", date: "2026-11-25", host: "س****ی — ۰۹۱****۱۱" },
  { title: "آپارتمان مبله نزدیک دریا", code: "VS-1404-0214", city: "چالوس", status: "ردشده", cls: "bg-red-100 text-red-700 border-red-200", date: "2026-11-24", host: "ر****ض — ۰۹۱****۸۵" },
];

const SAMPLE_REQUESTS = [
  { kind: "بازدید", icon: CalendarClock, title: "درخواست بازدید VS-V-1024", body: "علاقه‌مند به بازدید «ویلا دوبلکس ساحلی با استخر»" },
  { kind: "پیام", icon: MessagesSquare, title: "پیام از طریق صفحهٔ آگهی", body: "قیمت نهایی برای بازدید حضوری چقدر است؟" },
  { kind: "بازدید", icon: CalendarClock, title: "درخواست بازدید VS-V-1023", body: "علاقه‌مند به بازدید «باغ ۱۰۰۰ متری با بار و آب»" },
  { kind: "پیام", icon: MessagesSquare, title: "پیام پشتیبانی", body: "راهنمای ثبت آگهی اقامتگاه را می‌خواهم." },
];

const SAMPLE_AUDIT = [
  { action: "تأیید آگهی VS-1404-0217", actor: "مدیر (نمونه)", date: "2026-11-28" },
  { action: "تغییر تنظیمات سئو", actor: "مدیر ارشد (نمونه)", date: "2026-11-27" },
  { action: "ایجاد کاربر مشاور", actor: "مدیر (نمونه)", date: "2026-11-26" },
  { action: "به‌روزرسانی منطقهٔ جغرافیایی", actor: "سیستم", date: "2026-11-25" },
];

/** نمودار خطی ایستا (SVG) — جایگزین نمودار واقعی در دمو */
function DemoTrendChart() {
  const views = [18, 24, 20, 30, 28, 36, 34, 44, 40, 52, 48, 58, 55, 66];
  const listings = [4, 6, 5, 8, 7, 9, 8, 11, 10, 13, 12, 15, 14, 17];
  const w = 560, h = 200, pad = 8;
  const maxV = 70;
  const toPoints = (arr: number[]) =>
    arr.map((v, i) => `${pad + (i * (w - pad * 2)) / (arr.length - 1)},${h - pad - (v / maxV) * (h - pad * 2)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto" role="img" aria-label="نمودار نمونهٔ روند بازدید و آگهی">
      {[0.25, 0.5, 0.75].map((g) => (
        <line key={g} x1={pad} x2={w - pad} y1={h * g} y2={h * g} stroke="#e5e7eb" strokeDasharray="4 4" />
      ))}
      <polygon points={`${pad},${h - pad} ${toPoints(views)} ${w - pad},${h - pad}`} fill="#2d7b9522" />
      <polyline points={toPoints(views)} fill="none" stroke="#2d7b95" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <polyline points={toPoints(listings)} fill="none" stroke="#d4a017" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="7 5" />
      <text x={w - pad} y={pad + 12} textAnchor="end" fontSize="11" fill="#6b7280">نمودار نمونه — روند ۳۰ روزه</text>
    </svg>
  );
}

export default function DemoAdminPage() {
  return (
    <div dir="rtl" className="mx-auto max-w-7xl px-4 py-6">
      {/* هشدار حالت نمایشی */}
      <div className="mb-5 rounded-2xl border border-[#f2d98c] bg-[#fff8e6] p-4 flex items-start gap-3">
        <ShieldAlert className="h-5 w-5 text-[#b98a12] shrink-0 mt-0.5" />
        <div className="text-xs sm:text-[13px] leading-6 text-[#7a5b0f]">
          <span className="font-black">پیش‌نمایش فقط‌خواندنی با دادهٔ نمونه.</span> این صفحه به سامانهٔ
          واقعی متصل نیست؛ هیچ دادهٔ واقعی کاربران، هیچ دسترسی مدیریتی و هیچ عملیات تغییردهنده‌ای در
          این دمو وجود ندارد. در محصول خریداری‌شده، همین پنل با داده‌های زنده و دسترسی نقش‌محور کار می‌کند.
        </div>
      </div>

      {/* سربرگ */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-xl font-black flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" /> پنل مدیریت ویلاسنتو
          </h1>
          <p className="text-xs text-muted-foreground mt-1">حساب نمایشی · مدیر ارشد (دادهٔ نمونه)</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-xl border bg-muted/60 px-3.5 py-2 text-xs font-bold text-muted-foreground" title="در حالت دمو غیرفعال است">
          <Download className="h-4 w-4" /> خروجی Excel آگهی‌ها
          <Lock className="h-3 w-3" />
        </span>
      </div>

      <div className="flex flex-col lg:flex-row gap-5">
        {/* نوار کناری — ساختار واقعی، غیرفعال در دمو */}
        <aside className="lg:w-60 shrink-0">
          <nav className="flex lg:flex-col gap-1.5 overflow-x-auto pb-2 lg:pb-0" aria-label="بخش‌های مدیریت">
            {SECTIONS.map((s, i) => (
              <span
                key={s.key}
                title="در حالت دمو غیرفعال است"
                className={cn(
                  "flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-bold whitespace-nowrap",
                  i === 0
                    ? "bg-primary text-primary-foreground shadow"
                    : "border bg-card text-muted-foreground/70 cursor-not-allowed"
                )}
              >
                <s.icon className="h-4 w-4" /> {s.label}
                {i !== 0 && <Lock className="h-3 w-3 ms-auto opacity-60" />}
              </span>
            ))}
          </nav>
        </aside>

        <div className="flex-1 min-w-0 space-y-6">
          {/* کارت‌های KPI */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {KPIS.map((k) => (
              <div key={k.title} className="rounded-2xl border bg-card p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground font-semibold">{k.title}</span>
                  <span className={cn("grid h-8 w-8 place-items-center rounded-lg", TONE_CLASSES[k.tone])}>
                    <k.icon className="h-4 w-4" />
                  </span>
                </div>
                <div className="mt-2 text-xl font-black">{faNum(k.value.toLocaleString("en-US").replace(/,/g, "٬"))}</div>
                {k.hint && <div className="mt-1 text-[10px] text-muted-foreground">{k.hint}</div>}
              </div>
            ))}
          </div>

          {/* نمودارها */}
          <div className="grid lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-2xl border bg-card p-4">
              <h3 className="font-black text-sm mb-3">بازدید املاک، کلیک تماس، ثبت آگهی و کاربران جدید (۳۰ روز)</h3>
              <div dir="ltr"><DemoTrendChart /></div>
              <div className="mt-3 flex flex-wrap gap-3 text-[11px] font-semibold text-muted-foreground">
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#2d7b95]" /> بازدید</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#d4a017]" /> آگهی جدید</span>
                <span className="inline-flex items-center gap-1.5"><UserPlus className="h-3.5 w-3.5" /> کاربر جدید</span>
                <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" /> کلیک تماس</span>
              </div>
            </div>
            <div className="rounded-2xl border bg-card p-4">
              <h3 className="font-black text-sm mb-3">توزیع وضعیت آگهی‌ها</h3>
              <div className="space-y-3">
                {STATUS_BARS.map((b) => (
                  <div key={b.label}>
                    <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
                      <span>{b.label}</span>
                      <span>{faNum(b.pct)}٪</span>
                    </div>
                    <div className="mt-1 h-2.5 rounded-full bg-muted overflow-hidden">
                      <div className={cn("h-full rounded-full", b.cls)} style={{ width: `${b.pct}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* آخرین آگهی‌ها + درخواست‌ها */}
          <div className="grid lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-2xl border bg-card overflow-hidden">
              <div className="flex items-center justify-between p-4 pb-3">
                <h3 className="font-black text-sm">آخرین آگهی‌های ثبت‌شده</h3>
                <span className="text-[10px] rounded-full bg-muted px-2 py-1 text-muted-foreground">دادهٔ نمونه</span>
              </div>
              <div className="divide-y">
                {SAMPLE_LISTINGS.map((l) => (
                  <div key={l.code} className="flex items-center gap-3 px-4 py-3">
                    <span className="w-12 h-10 rounded-lg bg-muted overflow-hidden shrink-0 grid place-items-center">
                      <Newspaper className="h-4 w-4 text-muted-foreground/50" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold line-clamp-1">{l.title}</div>
                      <div className="text-[10px] text-muted-foreground mt-0.5">
                        {l.city} · {l.host} · {faDate(l.date)} · <span dir="ltr">{l.code}</span>
                      </div>
                    </div>
                    <span className={cn("text-[10px] rounded-full border px-2 py-1 shrink-0", l.cls)}>{l.status}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-2xl border bg-card p-4">
              <h3 className="font-black text-sm mb-3">درخواست‌ها و پیام‌های جدید</h3>
              <div className="space-y-2.5">
                {SAMPLE_REQUESTS.map((r) => (
                  <div key={r.title} className="text-xs">
                    <div className="font-bold flex items-center gap-1.5">
                      <r.icon className="h-3.5 w-3.5 text-primary" /> {r.title}
                    </div>
                    <div className="text-muted-foreground line-clamp-1 mt-0.5">{r.body}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* لاگ فعالیت */}
          <div className="rounded-2xl border bg-card p-4">
            <h3 className="font-black text-sm mb-3">آخرین فعالیت‌های کاربران</h3>
            <div className="grid md:grid-cols-2 gap-2">
              {SAMPLE_AUDIT.map((a) => (
                <div key={a.action} className="flex items-center justify-between text-xs rounded-lg bg-muted/50 px-3 py-2">
                  <span className="font-bold">{a.action}</span>
                  <span className="text-muted-foreground">{a.actor} · {faDate(a.date)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
