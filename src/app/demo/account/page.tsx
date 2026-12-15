import type { Metadata } from "next";
import { faNum, faDate, priceLine, LISTING_STATUS_LABELS, TRANSACTION_TYPE_LABELS } from "@/lib/fa";
import { cn } from "@/lib/utils";
import {
  UserRound, ShieldAlert, PlusCircle, Heart, CalendarClock, MessagesSquare,
  Settings, Lock, Eye, BedDouble, MapPin, Phone,
} from "lucide-react";

/**
 * پیش‌نمایش امن پنل کاربری — /demo/account
 * -------------------------------------------------------------
 * کامپوننت سرور، کاملاً ایستا و فقط‌خواندنی:
 *   - به دیتابیس یا API واقعی متصل نیست و هیچ دادهٔ واقعی نمایش نمی‌دهد
 *   - همهٔ اعداد، نام‌ها و آگهی‌ها «دادهٔ نمونه» هستند
 *   - هیچ دکمه یا فرم عملیاتی وجود ندارد
 *   - از فهرست شدن در موتورهای جستجو خارج است (noindex)
 */

export const metadata: Metadata = {
  title: { absolute: "پیش‌نمایش امن پنل کاربری | دموی ویلاسنتو" },
  description: "پیش‌نمایش فقط‌خواندنی پنل کاربری ویلاسنتو با دادهٔ نمونه.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/demo/account" },
};

/** زبانه‌های پنل کاربری — فقط برای نمایش ساختار */
const TABS = [
  { key: "listings", label: "آگهی‌های من", icon: PlusCircle, active: true },
  { key: "favorites", label: "علاقه‌مندی‌ها", icon: Heart },
  { key: "visits", label: "درخواست‌های بازدید", icon: CalendarClock },
  { key: "messages", label: "پیام‌ها", icon: MessagesSquare },
  { key: "settings", label: "اطلاعات حساب", icon: Settings },
];

/** آگهی‌های نمونهٔ حساب مالک — کاملاً فرضی */
const MY_LISTINGS = [
  {
    title: "ویلا دوبلکس ساحلی با استخر",
    type: "VILLA",
    tt: "STAY",
    city: "کلارآباد، مازندران",
    price: 3500000,
    status: "PUBLISHED",
    views: 214,
    date: "2026-11-20",
  },
  {
    title: "باغ ۷۰۰ متری با آلاچیق",
    type: "GARDEN",
    tt: "SALE",
    city: "تنکابن، مازندران",
    price: 18500000000,
    status: "PENDING",
    views: 0,
    date: "2026-12-01",
  },
];

/** علاقه‌مندی‌های نمونه */
const FAVORITES = [
  { title: "باغ‌ویلای دوخوابه در جنگل", city: "نوشهر", price: 2800000, tone: "from-teal-500/70 to-emerald-700/70" },
  { title: "آپارتمان مبله نزدیک دریا", city: "چالوس", price: 1900000, tone: "from-sky-500/70 to-blue-700/70" },
  { title: "ویلای سه‌خوابه ساحلی", city: "فریدون‌کنار", price: 4200000, tone: "from-amber-500/70 to-orange-600/70" },
];

const VISITS = [
  { code: "VS-V-1024", property: "ویلا دوبلکس ساحلی با استخر", status: "جدید", cls: "bg-amber-100 text-amber-800 border-amber-200", date: "2026-12-02" },
  { code: "VS-V-1019", property: "باغ‌ویلای دوخوابه در جنگل", status: "انجام‌شده", cls: "bg-emerald-100 text-emerald-800 border-emerald-200", date: "2026-11-18" },
];

const MESSAGES = [
  { from: "مشاور ویلاسنتو (نمونه)", body: "سلام؛ برای تکمیل مدارک آگهی «باغ ۷۰۰ متری» لطفاً تصویر سند را بارگذاری کنید.", date: "2026-12-01" },
  { from: "کاربر علاقه‌مند (نمونه)", body: "سلام، امکان بازدید در روزهای تعطیل هست؟", date: "2026-11-28" },
];

const STATUS_CLS: Record<string, string> = {
  PUBLISHED: "bg-emerald-100 text-emerald-800 border-emerald-200",
  PENDING: "bg-amber-100 text-amber-800 border-amber-200",
  APPROVED: "bg-teal-100 text-teal-800 border-teal-200",
  REJECTED: "bg-red-100 text-red-700 border-red-200",
  DRAFT: "bg-stone-100 text-stone-700 border-stone-200",
};

export default function DemoAccountPage() {
  return (
    <div dir="rtl" className="mx-auto max-w-7xl px-4 py-6">
      {/* هشدار حالت نمایشی */}
      <div className="mb-5 rounded-2xl border border-[#f2d98c] bg-[#fff8e6] p-4 flex items-start gap-3">
        <ShieldAlert className="h-5 w-5 text-[#b98a12] shrink-0 mt-0.5" />
        <div className="text-xs sm:text-[13px] leading-6 text-[#7a5b0f]">
          <span className="font-black">پیش‌نمایش فقط‌خواندنی با دادهٔ نمونه.</span> این صفحه به حساب
          واقعی متصل نیست؛ هیچ دادهٔ واقعی کاربران نمایش داده نمی‌شود و هیچ عملیات تغییردهنده‌ای وجود
          ندارد. در محصول خریداری‌شده، همین پنل با حساب واقعی شما و داده‌های زنده کار می‌کند.
        </div>
      </div>

      {/* سربرگ */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary font-black text-lg">م</span>
          <div>
            <h1 className="text-xl font-black flex items-center gap-2">
              پنل کاربری ویلاسنتو <UserRound className="h-5 w-5 text-primary" />
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">حساب نمایشی · مالک (دادهٔ نمونه) · <span dir="ltr">۰۹۱****۲۶</span></p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-xl border bg-muted/60 px-3.5 py-2 text-xs font-bold text-muted-foreground" title="در حالت دمو غیرفعال است">
          <PlusCircle className="h-4 w-4" /> ثبت آگهی جدید
          <Lock className="h-3 w-3" />
        </span>
      </div>

      <div className="flex flex-col lg:flex-row gap-5">
        {/* نوار کناری */}
        <aside className="lg:w-60 shrink-0">
          <nav className="flex lg:flex-col gap-1.5 overflow-x-auto pb-2 lg:pb-0" aria-label="بخش‌های پنل کاربری">
            {TABS.map((t) => (
              <span
                key={t.key}
                title={t.active ? "نمای فعال در دمو" : "در حالت دمو غیرفعال است"}
                className={cn(
                  "flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-bold whitespace-nowrap",
                  t.active
                    ? "bg-primary text-primary-foreground shadow"
                    : "border bg-card text-muted-foreground/70 cursor-not-allowed"
                )}
              >
                <t.icon className="h-4 w-4" /> {t.label}
                {!t.active && <Lock className="h-3 w-3 ms-auto opacity-60" />}
              </span>
            ))}
          </nav>
        </aside>

        <div className="flex-1 min-w-0 space-y-6">
          {/* آگهی‌های من */}
          <section>
            <h2 className="font-black text-sm mb-3">آگهی‌های من ({faNum(MY_LISTINGS.length)})</h2>
            <div className="space-y-3">
              {MY_LISTINGS.map((l) => (
                <div key={l.title} className="rounded-2xl border bg-card p-4 flex flex-wrap items-center gap-4">
                  <span className="w-20 h-16 rounded-xl bg-gradient-to-br from-[#2d7b95]/25 to-emerald-700/25 grid place-items-center shrink-0">
                    <BedDouble className="h-6 w-6 text-primary/70" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-black text-sm">{l.title}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" /> {l.city}</span>
                      <span>{TRANSACTION_TYPE_LABELS[l.tt] ?? l.tt}</span>
                      <span className="inline-flex items-center gap-1"><Eye className="h-3 w-3" /> {faNum(l.views)} بازدید</span>
                      <span>{faDate(l.date)}</span>
                    </div>
                  </div>
                  <div className="text-left shrink-0">
                    <div className="text-sm font-black text-primary">
                      {priceLine(l.tt, l.tt === "SALE" ? l.price : null, null, l.tt === "STAY" ? l.price : null)}
                    </div>
                    <span className={cn("mt-1 inline-block text-[10px] rounded-full border px-2 py-1", STATUS_CLS[l.status] ?? "")}>
                      {LISTING_STATUS_LABELS[l.status] ?? l.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-muted-foreground leading-6">
              گردش‌کار واقعی محصول: آگهی پس از ثبت، «در انتظار تأیید» می‌شود و پس از بررسی کارشناسان منتشر می‌گردد.
            </p>
          </section>

          {/* علاقه‌مندی‌ها */}
          <section>
            <h2 className="font-black text-sm mb-3">علاقه‌مندی‌ها (نمونه)</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {FAVORITES.map((f) => (
                <div key={f.title} className="rounded-2xl border bg-card overflow-hidden">
                  <div className={cn("h-24 bg-gradient-to-br grid place-items-center text-white/90", f.tone)}>
                    <BedDouble className="h-7 w-7" />
                  </div>
                  <div className="p-3">
                    <div className="text-xs font-bold line-clamp-1">{f.title}</div>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
                      <span>{f.city}</span>
                      <span className="font-bold text-primary">{priceLine("STAY", null, null, f.price)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* درخواست‌های بازدید + پیام‌ها */}
          <div className="grid md:grid-cols-2 gap-4">
            <section className="rounded-2xl border bg-card p-4">
              <h2 className="font-black text-sm mb-3">درخواست‌های بازدید (نمونه)</h2>
              <div className="space-y-2.5">
                {VISITS.map((v) => (
                  <div key={v.code} className="rounded-xl bg-muted/50 px-3 py-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold" dir="ltr">{v.code}</span>
                      <span className={cn("rounded-full border px-2 py-0.5 text-[10px]", v.cls)}>{v.status}</span>
                    </div>
                    <div className="mt-1 text-muted-foreground">{v.property} · {faDate(v.date)}</div>
                  </div>
                ))}
              </div>
            </section>
            <section className="rounded-2xl border bg-card p-4">
              <h2 className="font-black text-sm mb-3">پیام‌ها (نمونه)</h2>
              <div className="space-y-2.5">
                {MESSAGES.map((m) => (
                  <div key={m.body} className="rounded-xl bg-muted/50 px-3 py-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold inline-flex items-center gap-1.5"><MessagesSquare className="h-3.5 w-3.5 text-primary" /> {m.from}</span>
                      <span className="text-[10px] text-muted-foreground">{faDate(m.date)}</span>
                    </div>
                    <div className="mt-1 text-muted-foreground leading-5">{m.body}</div>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* یادداشت */}
          <div className="rounded-2xl border border-dashed border-muted-foreground/40 bg-muted/40 p-4 text-[11px] sm:text-xs text-muted-foreground leading-6">
            برای حفظ امنیت، در این دمو هیچ فرم، دکمهٔ عملیاتی یا تماس واقعی وجود ندارد؛ اطلاعات تماس
            مالکان فقط در محصول اصلی و پس از احراز هویت نمایش داده می‌شود.
            <span className="inline-flex items-center gap-1.5 mt-2 font-bold text-primary">
              <Phone className="h-3.5 w-3.5" />
              پشتیبانی دمو از طریق ویجت چت پایین صفحه در دسترس است.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
