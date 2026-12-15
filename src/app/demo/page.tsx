import type { Metadata } from "next";
import { siteUrl } from "@/lib/seoJson";
import { faNum } from "@/lib/fa";
import VilasentoFreeAdBanner from "@/components/site/VilasentoFreeAdBanner";
import {
  Home, Search, KeyRound, GitCompareArrows, BedDouble, PlusCircle, LogIn,
  UserRound, ShieldCheck, Newspaper, Headset, ShoppingCart, Phone, CheckCircle2,
  MonitorSmartphone, BadgeCheck, Bot, Globe, Database, Server, Palette,
  FileText, Layers, TrendingUp, ArrowLeft, Eye, Lock,
} from "lucide-react";

/**
 * صفحهٔ عمومی دموی ویلاسنتو — /demo
 * -------------------------------------------------------------
 * کامپوننت سرور (بدون "use client")، کاملاً ایستا:
 *   - هیچ فراخوانی API یا دیتابیس ندارد (حتی اگر دیتابیس قطع باشد، صفحه رندر می‌شود)
 *   - همهٔ پیوندها به مسیرهای واقعی سایت یا پیش‌نمایش‌های امنِ فقط‌خواندنی (/demo/admin و /demo/account) می‌روند
 *   - از کامپوننت موجود بنر «ثبت آگهی رایگان» دوباره استفاده می‌کند
 *
 * ⬇ آدرس صفحهٔ فروش محصول (مثلاً صفحهٔ محصول در راست‌چین) را در صورت نیاز تغییر دهید:
 */
const BUY_URL = "https://rtl-theme.com/";
const SUPPORT_PHONE = "09356966365";

export const metadata: Metadata = {
  title: { absolute: "دمو آنلاین ویلاسنتو | پیش‌نمایش زندهٔ سامانه قبل از خرید" },
  description:
    "نسخهٔ نمایشی عمومی ویلاسنتو: جستجوی املاک و اقامتگاه‌ها، فرایند ثبت آگهی رایگان، پیش‌نمایش امن پنل کاربری و پنل مدیریت با دادهٔ نمونه. رابط واقعی محصول را قبل از خرید ببینید.",
  alternates: { canonical: "/demo" },
  openGraph: {
    title: "دمو آنلاین ویلاسنتو | پیش‌نمایش زندهٔ سامانه قبل از خرید",
    description:
      "همهٔ بخش‌های ویلاسنتو را زنده تجربه کنید: جستجو، آگهی‌ها، اقامتگاه‌ها، ثبت آگهی رایگان و پنل‌ها با دادهٔ نمونه.",
    url: siteUrl("/demo"),
    type: "website",
    locale: "fa_IR",
  },
};

type TourItem = {
  title: string;
  desc: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  external?: boolean;
  preview?: boolean;
};

/** ۱۱ بخش تور دمو — همهٔ پیوندها واقعی و قابل دسترسی هستند */
const TOUR: TourItem[] = [
  { title: "صفحهٔ اصلی", desc: "طراحی لندینگ، آمار زنده، دسته‌بندی‌ها و بخش‌های اعتمادساز سایت", href: "/", icon: Home },
  { title: "جستجوی املاک و فیلترها", desc: "جستجوی پیشرفته با فیلتر معامله، نوع ملک، شهر و قیمت", href: "/#/search", icon: Search },
  { title: "آگهی‌های فروش", desc: "فهرست املاک فروشی با کارت‌های آگهی و مرتب‌سازی", href: "/#/search?tt=SALE", icon: KeyRound },
  { title: "رهن و اجاره", desc: "املاک رهنی و اجاره‌ای با نمایش رهن + اجاره", href: "/#/search?tt=RAHN_RENT", icon: FileText },
  { title: "مقایسهٔ املاک", desc: "مقایسهٔ همزمان چند ملک انتخابی در یک جدول", href: "/#/compare", icon: GitCompareArrows },
  { title: "اقامتگاه‌ها و جزئیات", desc: "فهرست اقامتگاه‌های قابل رزرو؛ سپس هر کارت را باز کنید تا صفحهٔ جزئیات واقعی را ببینید", href: "/stay", icon: BedDouble },
  { title: "ثبت آگهی رایگان", desc: "فرایند چندمرحله‌ای ثبت آگهی (برای ادامه، ورود/ثبت‌نام واقعی لازم است)", href: "/#/new-listing", icon: PlusCircle },
  { title: "ورود و ثبت‌نام", desc: "پنجرهٔ واقعی احراز هویت با ورود شمارهٔ موبایل و رمز عبور", href: "/#/?auth=1", icon: LogIn },
  { title: "پیش‌نمایش پنل کاربری", desc: "آگهی‌های من، علاقه‌مندی‌ها، درخواست‌ها و پیام‌ها — دادهٔ نمونه و فقط‌خواندنی", href: "/demo/account", icon: UserRound, preview: true },
  { title: "پیش‌نمایش پنل مدیریت", desc: "داشبورد مدیریت با آمار، نمودار و بخش‌ها — دادهٔ نمونه و فقط‌خواندنی", href: "/demo/admin", icon: ShieldCheck, preview: true },
  { title: "مقالات و وبلاگ", desc: "سیستم مدیریت محتوا با مقالات سئوشده", href: "/articles", icon: Newspaper },
];

const FEATURES = [
  { icon: Search, title: "جستجوی پیشرفته و نقشه", desc: "فیلتر چندلایهٔ معامله/نوع/موقعیت به‌همراه نقشهٔ تعاملی نشان برای انتخاب منطقه." },
  { icon: BadgeCheck, title: "گردش‌کار تأیید آگهی", desc: "ثبت آگهی توسط مالک، بررسی و تأیید توسط کارشناسان و سپس انتشار — همان منطق واقعی سامانه." },
  { icon: UserRound, title: "پنل چندنقشی", desc: "نقش‌های مدیر ارشد، مدیر، مشاور، مالک و کاربر با دسترسی‌های مجزا و امن." },
  { icon: BedDouble, title: "اقامتگاه و رزرو", desc: "تقویم شمسی، قیمت شبانه و درخواست رزرو اقامتگاه‌های بومی و ویلاها." },
  { icon: Headset, title: "پشتیبانی آنلاین", desc: "چت زندهٔ پشتیبانی در همهٔ صفحات به‌همراه جداسازی نقش پشتیبان و مدیر." },
  { icon: Bot, title: "ربات‌های پیام‌رسان", desc: "اتصال به تلگرام و بله برای اطلاع‌رسانی آگهی‌ها و پیگیری گفتگوها." },
  { icon: Globe, title: "سئوی خودکار", desc: "دستیار هوشمند سئو، نقشهٔ سایت خودکار، دادهٔ ساخت‌یافته و صفحات شهر/منطقه." },
  { icon: TrendingUp, title: "موتور رشد و تحلیل", desc: "پایش بازدید، کلیک تماس و قیف جذب کاربر در داشبورد مدیریت." },
];

const STACK = [
  { icon: Server, label: "Next.js 16 (App Router)" },
  { icon: Layers, label: "React 19" },
  { icon: FileText, label: "TypeScript" },
  { icon: Palette, label: "Tailwind CSS v4" },
  { icon: Database, label: "Prisma 6 + SQLite" },
  { icon: Lock, label: "NextAuth" },
  { icon: MonitorSmartphone, label: "کاملاً ریسپانسیو (RTL)" },
];

export default function DemoPage() {
  return (
    <div dir="rtl" className="pb-16">
      {/* ─────────────── Hero ─────────────── */}
      <section className="relative overflow-hidden border-b bg-card">
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage: "radial-gradient(#2d7b95 1.4px, transparent 1.4px)",
            backgroundSize: "26px 26px",
          }}
          aria-hidden="true"
        />
        <div className="relative mx-auto max-w-7xl px-4 py-12 sm:py-16 text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/5 px-4 py-1.5 text-xs sm:text-sm font-bold text-primary">
            <Eye className="h-4 w-4" />
            نسخهٔ نمایشی زنده — بدون نیاز به ثبت‌نام
          </span>
          <h1 className="mt-5 text-3xl sm:text-5xl font-black leading-snug">
            ویلاسنتو را قبل از خرید، <span className="text-primary">واقعاً تجربه کنید</span>
          </h1>
          <p className="mt-4 mx-auto max-w-2xl text-sm sm:text-base text-muted-foreground leading-7">
            این صفحه یک دموی عمومی از محصول ویلاسنتو است. همهٔ پیوندها به صفحات واقعی سایت یا
            پیش‌نمایش‌های امنِ فقط‌خواندنی می‌روند؛ پنل‌های مدیریت و کاربری با دادهٔ نمونه نمایش داده
            می‌شوند و هیچ دادهٔ واقعی کاربران یا دسترسی مدیریتی در معرض دید نیست.
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <a
              href="#tour"
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-6 py-3 text-sm font-bold text-primary-foreground shadow hover:opacity-95 transition-opacity"
            >
              شروع تور دمو
              <ArrowLeft className="h-4 w-4" />
            </a>
            <a
              href={BUY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-xl border-2 border-[#d4a017] bg-[#ffc94d]/20 px-6 py-3 text-sm font-bold text-[#8a6a10] hover:bg-[#ffc94d]/35 transition-colors"
            >
              <ShoppingCart className="h-4 w-4" />
              خرید سورس کد
            </a>
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
            {STACK.map((s) => (
              <span
                key={s.label}
                className="inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-muted-foreground"
              >
                <s.icon className="h-3.5 w-3.5 text-primary" />
                {s.label}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ─────────────── بنر رسمی ثبت آگهی رایگان (کامپوننت واقعی سایت) ─────────────── */}
      <section className="mx-auto max-w-7xl px-4 py-8 sm:py-10">
        <VilasentoFreeAdBanner />
      </section>

      {/* ─────────────── تور ۱۱ بخشی دمو ─────────────── */}
      <section id="tour" className="mx-auto max-w-7xl px-4 py-8 scroll-mt-20">
        <div className="mb-6">
          <h2 className="text-xl sm:text-2xl font-black">تور دمو — {faNum(11)} بخش قابل مشاهده</h2>
          <p className="mt-2 text-sm text-muted-foreground leading-6">
            روی هر بخش بزنید تا همان صفحهٔ واقعی یا پیش‌نمایش امن آن باز شود. بخش‌های دارای برچسب
            «پیش‌نمایش امن» با دادهٔ نمونه و به‌صورت فقط‌خواندنی اجرا می‌شوند.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {TOUR.map((item) => (
            <a
              key={item.href + item.title}
              href={item.href}
              className="group rounded-2xl border bg-card p-5 hover:border-primary/40 hover:shadow-md transition-all"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                  <item.icon className="h-5 w-5" />
                </span>
                {item.preview ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#fff3d6] px-2.5 py-1 text-[10px] font-bold text-[#8a6a10]">
                    <Lock className="h-3 w-3" />
                    پیش‌نمایش امن
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700">
                    <CheckCircle2 className="h-3 w-3" />
                    صفحهٔ واقعی
                  </span>
                )}
              </div>
              <h3 className="mt-3 font-black text-sm sm:text-base">{item.title}</h3>
              <p className="mt-1.5 text-xs sm:text-[13px] text-muted-foreground leading-6">{item.desc}</p>
              <span className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-primary opacity-80 group-hover:opacity-100 transition-opacity">
                مشاهده
                <ArrowLeft className="h-3.5 w-3.5" />
              </span>
            </a>
          ))}
        </div>

        {/* پشتیبانی زنده — در همین صفحات فعال است */}
        <div className="mt-4 rounded-2xl border border-primary/25 bg-primary/5 p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
              <Headset className="h-5 w-5" />
            </span>
            <div>
              <h3 className="font-black text-sm sm:text-base">پشتیبانی آنلاین (زنده)</h3>
              <p className="mt-1 text-xs sm:text-[13px] text-muted-foreground leading-6">
                ویجت چت پشتیبانی در گوشهٔ پایین همین صفحه فعال است — همین حالا امتحان کنید.
              </p>
            </div>
          </div>
          <a
            href={`tel:${SUPPORT_PHONE}`}
            className="inline-flex items-center gap-2 rounded-xl border border-primary/30 bg-background px-4 py-2.5 text-xs font-bold text-primary hover:bg-primary/5 transition-colors"
          >
            <Phone className="h-4 w-4" />
            <span dir="ltr">{faNum(SUPPORT_PHONE)}</span>
          </a>
        </div>
      </section>

      {/* ─────────────── امکانات کلیدی محصول ─────────────── */}
      <section className="border-y bg-card">
        <div className="mx-auto max-w-7xl px-4 py-10">
          <h2 className="text-xl sm:text-2xl font-black">امکانات کلیدی محصول</h2>
          <p className="mt-2 text-sm text-muted-foreground leading-6">
            خلاصهٔ ماژول‌هایی که در سورس کامل ویلاسنتو تحویل داده می‌شوند.
          </p>
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-2xl border bg-background p-5">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
                  <f.icon className="h-5 w-5" />
                </span>
                <h3 className="mt-3 font-black text-sm">{f.title}</h3>
                <p className="mt-1.5 text-xs text-muted-foreground leading-6">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ─────────────── پیش‌نمایش امن پنل‌ها ─────────────── */}
      <section className="mx-auto max-w-7xl px-4 py-10">
        <h2 className="text-xl sm:text-2xl font-black">پیش‌نمایش امن پنل‌ها</h2>
        <p className="mt-2 text-sm text-muted-foreground leading-6">
          برای حفظ امنیت، پنل مدیریت و پنل کاربری در دمو با «دادهٔ نمونه» و به‌صورت فقط‌خواندنی ارائه
          می‌شود؛ به دیتابیس واقعی متصل نیست، هیچ API مدیریتی صدا نمی‌زند و از فهرست موتورهای جستجو
          خارج است.
        </p>
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
          <a href="/demo/admin" className="group rounded-2xl border-2 border-primary/25 bg-card p-6 hover:border-primary/50 transition-colors">
            <div className="flex items-center gap-3">
              <span className="grid h-12 w-12 place-items-center rounded-xl bg-primary text-primary-foreground">
                <ShieldCheck className="h-6 w-6" />
              </span>
              <div>
                <h3 className="font-black">پنل مدیریت</h3>
                <span className="text-xs text-muted-foreground">داشبورد، آگهی‌ها، کاربران، مناطق، سئو و…</span>
              </div>
            </div>
            <p className="mt-3 text-xs text-muted-foreground leading-6">
              آمار کل سامانه، نمودار روند، آخرین آگهی‌ها و لاگ فعالیت‌ها — همه با اعداد فرضی و بدون هیچ
              دکمهٔ عملیاتی.
            </p>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-primary">
              مشاهدهٔ پیش‌نمایش
              <ArrowLeft className="h-3.5 w-3.5 group-hover:-translate-x-1 transition-transform" />
            </span>
          </a>
          <a href="/demo/account" className="group rounded-2xl border-2 border-primary/25 bg-card p-6 hover:border-primary/50 transition-colors">
            <div className="flex items-center gap-3">
              <span className="grid h-12 w-12 place-items-center rounded-xl bg-primary text-primary-foreground">
                <UserRound className="h-6 w-6" />
              </span>
              <div>
                <h3 className="font-black">پنل کاربری</h3>
                <span className="text-xs text-muted-foreground">آگهی‌های من، علاقه‌مندی‌ها، درخواست‌ها، پیام‌ها</span>
              </div>
            </div>
            <p className="mt-3 text-xs text-muted-foreground leading-6">
              نمای حساب مالک/کاربر با وضعیت آگهی‌ها و گردش‌کار تأیید — با دادهٔ نمونه و فقط‌خواندنی.
            </p>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-primary">
              مشاهدهٔ پیش‌نمایش
              <ArrowLeft className="h-3.5 w-3.5 group-hover:-translate-x-1 transition-transform" />
            </span>
          </a>
        </div>
      </section>

      {/* ─────────────── فراخوان خرید ─────────────── */}
      <section className="mx-auto max-w-7xl px-4 pb-12">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-l from-[#175a39] via-[#1d6a45] to-[#2d7b95] p-8 sm:p-10 text-white">
          <div
            className="absolute inset-0 opacity-15"
            style={{
              backgroundImage: "radial-gradient(rgba(255,255,255,.5) 1.4px, transparent 1.4px)",
              backgroundSize: "24px 24px",
            }}
            aria-hidden="true"
          />
          <div className="relative flex flex-col lg:flex-row lg:items-center gap-6 justify-between">
            <div className="max-w-2xl">
              <h2 className="text-2xl sm:text-3xl font-black leading-snug">
                قصد راه‌اندازی ویلاسنتو را دارید؟ <span className="text-[#ffc94d]">سورس کامل را تهیه کنید</span>
              </h2>
              <p className="mt-3 text-sm sm:text-[15px] leading-7 text-white/85">
                این صفحه صرفاً یک نسخهٔ نمایشی است؛ سورس کامل، راهنمای نصب، مستندات و سفارشی‌سازی
                طبق شرایط نهایی خرید ارائه می‌شود. معماری محصول روی هاست cPanel اجرا می‌شود و برای
                توسعهٔ آینده آماده است.
              </p>
              <ul className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[13px] text-white/90">
                {[
                  "سورس کامل TypeScript بدون کد رمزشده",
                  "پنل مدیریت و کاربری کامل با نقش‌ها",
                  "سئوی فنی آماده برای موتورهای جستجو",
                  "پشتیبانی نصب طبق شرایط خرید",
                ].map((t) => (
                  <li key={t} className="inline-flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-[#ffc94d] shrink-0" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-col gap-3 shrink-0">
              <a
                href={BUY_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#ffcd4f] to-[#f2a51f] px-7 py-3.5 text-base font-black text-[#1c2a12] shadow-lg hover:-translate-y-0.5 transition-transform"
              >
                <ShoppingCart className="h-5 w-5" />
                مشاهدهٔ صفحهٔ خرید
              </a>
              <a
                href={`tel:${SUPPORT_PHONE}`}
                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-white/40 bg-white/10 px-7 py-3 text-sm font-bold text-white hover:bg-white/20 transition-colors"
              >
                <Phone className="h-4 w-4" />
                <span dir="ltr">{faNum(SUPPORT_PHONE)}</span>
                <span>تماس با کارشناس فروش</span>
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* ─────────────── یادداشت دموبودن ─────────────── */}
      <section className="mx-auto max-w-7xl px-4">
        <div className="rounded-2xl border border-dashed border-muted-foreground/40 bg-muted/40 p-5 text-xs sm:text-[13px] text-muted-foreground leading-6">
          <span className="font-bold text-foreground">توجه:</span> این یک دموی عمومی از محصول ویلاسنتو
          است. پنل‌های مدیریت و کاربری در این نسخه با دادهٔ نمونه و به‌صورت فقط‌خواندنی نمایش داده
          می‌شوند؛ هیچ رمز عبور، شمارهٔ تماس واقعی کاربران یا دسترسی مدیریتی در معرض دید نیست و هیچ
          تعاملی در این دمو داده‌های سامانهٔ واقعی را تغییر نمی‌دهد.
        </div>
      </section>
    </div>
  );
}
