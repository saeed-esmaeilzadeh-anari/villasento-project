import type { ReactNode } from "react";
import Link from "next/link";
import { Info, ArrowRight } from "lucide-react";

/**
 * پوستهٔ مشترک نسخهٔ نمایشی (/demo/*)
 * -------------------------------------------------------------
 * یک نوار اطلاع‌رسانی ثابت بالای همهٔ صفحات دمو می‌گذارد تا بازدیدکننده
 * همیشه بداند در «حالت نمایشی» است. هیچ تغییری در فایل‌های موجود ایجاد
 * نمی‌کند و هیچ فراخوانی API یا دیتابیس ندارد.
 */

export default function DemoLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      {/* نوار حالت نمایشی */}
      <div className="bg-[#fff8e6] border-b border-[#f2d98c] text-[#7a5b0f]" dir="rtl">
        <div className="mx-auto max-w-7xl px-4 py-2 flex flex-wrap items-center justify-center sm:justify-between gap-2 text-xs sm:text-[13px] font-semibold">
          <span className="inline-flex items-center gap-1.5">
            <Info className="h-4 w-4 shrink-0" />
            حالت نمایشی ویلاسنتو — داده‌ها نمونه‌اند و هیچ تغییری در سامانهٔ واقعی ذخیره نمی‌شود
          </span>
          <Link
            href="/demo"
            className="inline-flex items-center gap-1 rounded-lg border border-[#e3c25a] bg-white/60 px-2.5 py-1 font-bold hover:bg-white transition-colors"
          >
            <ArrowRight className="h-3.5 w-3.5" />
            بازگشت به صفحهٔ دمو
          </Link>
        </div>
      </div>

      <main className="flex-1">{children}</main>

      <footer className="border-t py-6" dir="rtl">
        <div className="mx-auto max-w-7xl px-4 text-center text-xs text-muted-foreground">
          نسخهٔ نمایشی محصول ویلاسنتو (VillaSento) — تمام بخش‌های واقعی محصول طبق شرایط نهایی خرید ارائه می‌شود.
        </div>
      </footer>
    </div>
  );
}
