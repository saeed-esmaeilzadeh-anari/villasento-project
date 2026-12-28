/**
 * کارت شناور «اقامتگاه‌های پیشنهادی ویلاسنتو» در صفحه مقاله —
 * ۳ کارت اقامتگاه واقعی مرتبط با موضوع مقاله (تگ/منطقه یا انتخاب ویرایشگر).
 * Server-safe.
 */

import Link from "next/link";
import { faNum, shortMoney } from "@/lib/fa";
import { BedDouble, Users, MapPin, Sparkles } from "lucide-react";
import type { SuggestedStayT } from "@/server/services/content";

export function SuggestedStays({ stays }: { stays: SuggestedStayT[] }) {
  if (!stays.length) return null;
  return (
    <aside className="my-8 rounded-2xl border border-primary/20 bg-gradient-to-bl from-primary/5 via-card to-card p-4 md:p-5" aria-label="اقامتگاه‌های پیشنهادی ویلاسنتو">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-black">
          <Sparkles className="h-4 w-4 text-primary" />
          اقامتگاه‌های پیشنهادی ویلاسنتو
        </h2>
        <Link href="/stay" className="flex shrink-0 items-center gap-1 text-xs font-bold text-primary hover:underline">
          همه اقامتگاه‌ها
        </Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {stays.map((s) => (
          <Link
            key={s.id}
            href={`/stay/${encodeURIComponent(s.slug ?? s.id)}`}
            className="group overflow-hidden rounded-xl border bg-card transition-all hover:border-primary/30 hover:shadow-md"
          >
            <span className="block aspect-[16/10] overflow-hidden bg-muted">
              {s.image ? (
                <img src={s.image} alt={s.title} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
              ) : null}
            </span>
            <span className="block p-3">
              <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <MapPin className="h-3 w-3" /> {s.locationLabel}
              </span>
              <span className="mt-1 block text-xs font-bold leading-5 line-clamp-2 transition-colors group-hover:text-primary">{s.title}</span>
              <span className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
                <span className="flex items-center gap-2">
                  <span className="flex items-center gap-1"><BedDouble className="h-3 w-3" /> {faNum(s.bedrooms)}</span>
                  <span className="flex items-center gap-1"><Users className="h-3 w-3" /> {faNum(s.capacity)}</span>
                </span>
                <span className="font-black text-primary">{shortMoney(s.basePrice)}</span>
              </span>
            </span>
          </Link>
        ))}
      </div>
      <p className="mt-3 text-[11px] leading-5 text-muted-foreground">
        این اقامتگاه‌ها بر اساس موضوع مقاله انتخاب شده‌اند؛ برای دیدن گزینه‌های بیشتر، تاریخ ورود و خروج خود را در صفحه اقامتگاه‌ها انتخاب کنید.
      </p>
    </aside>
  );
}
