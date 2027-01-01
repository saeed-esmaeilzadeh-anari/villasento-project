import { CalendarDays, Home, PlusCircle, Search, UserRound } from "lucide-react";
import { Link } from "@/lib/router";

const itemClass = "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-xs font-bold text-muted-foreground aria-[current=page]:text-primary";

/** ناوبری پایین صفحه اصلی در موبایل */
export function MobileBottomNav() {
  return (
    <nav aria-label="دسترسی سریع" className="vs-bottom-nav fixed inset-x-0 bottom-0 z-40 flex border-t bg-card/95 pb-[env(safe-area-inset-bottom)] shadow-lg backdrop-blur md:hidden">
      <Link to="/" className={itemClass} aria-current="page"><Home className="h-5 w-5" aria-hidden />خانه</Link>
      <a href="/stay" className={itemClass}><CalendarDays className="h-5 w-5" aria-hidden />اجاره روزانه</a>
      <Link to="/new-listing" className={itemClass}><PlusCircle className="h-5 w-5" aria-hidden />ثبت آگهی</Link>
      <a href="/l/buy-villa" className={itemClass}><Search className="h-5 w-5" aria-hidden />خرید ویلا</a>
      <Link to="/account" className={itemClass}><UserRound className="h-5 w-5" aria-hidden />حساب من</Link>
    </nav>
  );
}
