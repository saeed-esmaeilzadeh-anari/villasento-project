"use client";

import { Link } from "@/lib/router";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { faNum, BRAND, nowJalali, telHref } from "@/lib/fa";
import { Phone, Mail, MapPin, Clock } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

type HomeData = {
  site?: { name: string; tagline: string; supportPhone: string; email: string; address: string };
  social?: { label: string; url: string }[];
};

export function Footer() {
  // loading → skeleton rows (no layout jump); error → quiet degradation (S10 audit fix)
  const { data: pages, isError: pagesError } = useQuery({
    queryKey: ["cms-all"],
    queryFn: () => api.get<{ slug: string; title: string }[]>("/api/cms/all"),
  });
  const { data: home, isError: homeError } = useQuery({
    // Header and HomeView use the same endpoint; share their cache to avoid
    // issuing another /api/home request solely for the footer.
    queryKey: ["home"],
    queryFn: () => api.get<HomeData>("/api/home"),
    staleTime: 5 * 60 * 1000,
  });
  const j = nowJalali();
  const site = home?.site;
  const siteLoading = !home && !homeError;

  return (
    <footer className="vs-site-footer mt-auto border-t bg-card">
      <div className="mx-auto max-w-7xl px-4 py-10 grid gap-8 md:grid-cols-4 lg:grid-cols-5 text-sm">
        <div>
          <div className="flex items-center gap-2 mb-3">
            <span className="w-8 h-8 rounded-lg bg-primary text-primary-foreground grid place-items-center font-black text-sm">VS</span>
            <span className="font-black text-primary text-lg">{site?.name ?? BRAND}</span>
          </div>
          <p className="text-muted-foreground leading-6 text-xs">
            {site?.tagline ?? "مرجع خرید، فروش، رهن و اجاره باغ، ویلا، باغ‌ویلا و املاک تفریحی و مسکونی با آگهی‌های تأییدشده."}
          </p>
          {!!home?.social?.length && (
            <div className="flex flex-wrap gap-2 mt-3">
              {home.social.map((s) => (
                <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className="text-xs rounded-lg border px-2.5 py-1.5 text-muted-foreground hover:text-primary hover:border-primary/40 transition-colors">
                  {s.label}
                </a>
              ))}
            </div>
          )}
        </div>
        <div>
          <div className="font-bold mb-3">دسترسی سریع</div>
          <ul className="space-y-2 text-muted-foreground">
            <li><Link to="/search" className="hover:text-primary">جستجوی همه املاک</Link></li>
            <li><a href="/stay" className="hover:text-primary font-semibold text-primary">اجاره روزانه ویلا و باغ‌ویلا</a></li>
            <li><a href="/l/rent-villa" className="hover:text-primary">رهن و اجاره ماهانه ویلا</a></li>
            <li><a href="/l/buy-villa" className="hover:text-primary">خرید ویلا و باغ‌ویلا</a></li>
            <li><a href="/host/stays" className="hover:text-primary">ثبت و مدیریت اقامتگاه</a></li>
            <li><Link to="/search?tt=RAHN" className="hover:text-primary">رهن کامل</Link></li>
            <li><Link to="/new-listing" className="hover:text-primary">ثبت آگهی ملک</Link></li>
            <li><Link to="/articles" className="hover:text-primary">بلاگ ویلاسنتو</Link></li>
          </ul>
        </div>
        <div>
          <div className="font-bold mb-3">مناطق پرتقاضا</div>
          <ul className="space-y-2 text-muted-foreground">
            <li><a href="/city/mashhad" className="hover:text-primary">املاک مشهد</a></li>
            <li><a href="/l/buy-villa-mashhad" className="hover:text-primary">خرید ویلا در مشهد</a></li>
            <li><a href="/region/santoo-road" className="hover:text-primary">املاک جاده سنتو</a></li>
            <li><a href="/region/chahar-fasl" className="hover:text-primary">املاک چهارفصل</a></li>
            <li><a href="/region/razaviyeh" className="hover:text-primary">املاک رضویه</a></li>
            <li><a href="/region/shahnameh" className="hover:text-primary">املاک شاهنامه</a></li>
            <li><a href="/city/shandiz" className="hover:text-primary">املاک شاندیز</a></li>
          </ul>
        </div>
        <div>
          <div className="font-bold mb-3">راهنما و قوانین</div>
          {pagesError ? null : pages === undefined ? (
            <ul className="space-y-2" role="status" aria-label="در حال دریافت صفحات راهنما">
              {[1, 2, 3].map((i) => <li key={i}><Skeleton className="h-4 w-28" /></li>)}
            </ul>
          ) : (
            <ul className="space-y-2 text-muted-foreground">
              {pages.map((p) => (
                <li key={p.slug}><Link to={`/page/${p.slug}`} className="hover:text-primary">{p.title}</Link></li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <div className="font-bold mb-3">ارتباط با ما</div>
          {siteLoading ? (
            <ul className="space-y-2.5" role="status" aria-label="در حال دریافت اطلاعات تماس">
              {[1, 2, 3].map((i) => <li key={i}><Skeleton className="h-4 w-32" /></li>)}
            </ul>
          ) : (
            <ul className="space-y-2.5 text-muted-foreground text-xs leading-6">
              <li className="flex items-center gap-2">
                <Phone className="h-3.5 w-3.5 shrink-0" />
                <a href={telHref(site?.supportPhone ?? "09356966365")} className="hover:text-primary transition-colors" dir="ltr">
                  {site?.supportPhone ? faNum(site.supportPhone) : faNum("09356966365")}
                </a>
              </li>
              <li className="flex items-center gap-2"><Mail className="h-3.5 w-3.5 shrink-0" /> {site?.email ?? "info@vilasento.ir"}</li>
              <li className="flex items-start gap-2"><MapPin className="h-3.5 w-3.5 shrink-0 mt-1" /> {site?.address ?? "تهران"}</li>
              <li className="flex items-center gap-2"><Clock className="h-3.5 w-3.5 shrink-0" /> شنبه تا پنجشنبه ۹ تا ۱۸</li>
              <li className="pt-2 text-[11px]">© {faNum(j.jy)} {site?.name ?? BRAND} — تمامی حقوق محفوظ است</li>
            </ul>
          )}
        </div>
      </div>
    </footer>
  );
}
