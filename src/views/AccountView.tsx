"use client";

import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type Me, type VisitT, type Lookups, type PropertyCardT } from "@/lib/api";
import { Link, navigate } from "@/lib/router";
import { useAuth, useHistory } from "@/lib/store";
import { useSeo } from "@/lib/seo";
import {
  faNum, faDateTime, shortMoney, priceLine, money,
  LISTING_STATUS_LABELS, LISTING_STATUS_COLORS, VISIT_STATUS_LABELS, VISIT_STATUS_COLORS, ROLE_LABELS,
} from "@/lib/fa";
import { PropertyCard } from "@/components/site/PropertyCard";
import { useFavoriteItems } from "@/lib/favorites";
import { PropertyStatusBadge, EmptyState, ErrorState, StatCard } from "@/components/site/misc";
import { BookingsTab } from "@/views/BookingsTab";
import { WalletTab } from "@/views/WalletTab";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  LayoutDashboard, ListChecks, Heart, CalendarClock, MessagesSquare, Bell, Building2, Target, BookmarkPlus, Trash2 as TrashIcon, Handshake as HandshakeIcon, Gift, Mail,
  History, UserRound, PlusCircle, Eye, Trash2, Send, RefreshCcw, Pencil,
  KeyRound, Loader2, ShieldAlert, Clock3, MapPin, ChevronLeft, Smartphone, Receipt,
  ShieldCheck, PhoneCall, FileDown, BadgeCheck, Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type MyListing = {
  id: string; code: string; title: string; typeLabel: string; ttLabel: string; transactionType: string;
  city: string; province: string; status: string; statusLabel: string; rejectionReason: string | null;
  salePrice: number | null; rahnAmount: number | null; rentAmount: number | null;
  viewCount: number; isFeatured: boolean; image: string | null;
  visitsCount: number; favoritesCount: number;
  contactClicks: number; verifiedKinds: string[]; pendingVerifications: number;
  score: { score: number; missing: { key: string; label: string }[] };
  publishedAt: string | null; expiresAt: string | null; createdAt: string;
};

const TABS = [
  { key: "overview", label: "نمای کلی", icon: LayoutDashboard },
  { key: "bookings", label: "رزروهای من", icon: Receipt },
  { key: "wallet", label: "کیف پول", icon: Wallet },
  { key: "listings", label: "آگهی‌های من", icon: ListChecks },
  { key: "visits", label: "درخواست‌های بازدید", icon: CalendarClock },
  { key: "messages", label: "پیام‌ها", icon: MessagesSquare },
  { key: "favorites", label: "علاقه‌مندی‌ها", icon: Heart },
  { key: "hunter", label: "شکارچی ملک", icon: Target },
  { key: "activity", label: "تاریخچه فعالیت", icon: History },
  { key: "profile", label: "پروفایل و امنیت", icon: UserRound },
];

export function AccountView({ tab: tabProp }: { tab?: string }) {
  const { me, loading } = useAuth();
  // derive tab from prop when provided; local state otherwise
  const [tabState, setTab] = useState("overview");
  const tab = tabProp ?? tabState;

  useSeo({ title: "پنل کاربری | ویلاسنتو", path: "/account", noIndex: true });

  useEffect(() => {
    if (!loading && !me) navigate("/?auth=1");
  }, [loading, me]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paymentResult = params.get("payment");
    if (paymentResult === "sandbox-success") {
      toast.info("پرداخت آزمایشی زرین‌پال با موفقیت تأیید شد؛ هیچ موجودی واقعی یا رزرو قطعی تغییر نکرد.");
    } else if (paymentResult === "sandbox-failed") {
      toast.warning("پرداخت آزمایشی تأیید نشد. هیچ مبلغ یا موجودی واقعی تغییر نکرد.");
    } else {
      return;
    }
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete("payment");
    cleanUrl.searchParams.delete("transaction");
    window.history.replaceState(window.history.state, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
  }, []);

  if (!me) {
    return (
      <div className="mx-auto max-w-lg px-4 py-24">
        <Skeleton className="h-32 rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="vs-dashboard-shell vs-account-shell mx-auto max-w-7xl px-4 py-6 sm:py-8">
      <header className="vs-dashboard-hero vs-account-hero mb-6">
        <div className="vs-dashboard-hero-copy">
          <div className="vs-dashboard-eyebrow"><span className="vs-dashboard-eyebrow-dot" /> فضای شخصی شما در ویلاسنتو</div>
          <h1 className="vs-dashboard-hero-title">
            خوش آمدید، {me.fullName?.trim() || "همراه ویلاسنتو"}
          </h1>
          <p className="vs-dashboard-hero-description">
            آگهی‌ها، رزروها و ارتباطات خود را در یک فضای ساده و منظم مدیریت کنید.
          </p>
          <div className="vs-dashboard-hero-meta">
            <span><UserRound className="h-3.5 w-3.5" /> {ROLE_LABELS[me.role] ?? me.role}</span>
            <span><Smartphone className="h-3.5 w-3.5" /> <bdi dir="ltr">{faNum(me.phone)}</bdi></span>
            {me.isHostVerified && <span><ShieldCheck className="h-3.5 w-3.5" /> میزبان تأییدشده</span>}
          </div>
        </div>
        <div className="vs-dashboard-hero-actions">
          <a href="/host/stays" className="vs-dashboard-hero-secondary">
            <Building2 className="h-4 w-4" /> مدیریت اقامتگاه‌ها
          </a>
          <Button asChild className="vs-dashboard-hero-primary">
            <Link to="/new-listing"><PlusCircle className="h-4 w-4" /> ثبت آگهی جدید</Link>
          </Button>
        </div>
        <div className="vs-dashboard-hero-decoration" aria-hidden="true" />
      </header>

      <Tabs value={tab} onValueChange={(v) => { setTab(v); window.location.hash = `#/account/${v}`; }} dir="rtl" className="vs-account-layout grid grid-cols-1 gap-4 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-6">
        <TabsList className="vs-account-nav h-auto w-full flex-nowrap justify-start gap-1 overflow-x-auto rounded-2xl border border-border/70 bg-card p-2 shadow-sm lg:sticky lg:top-20 lg:flex-col lg:items-stretch lg:self-start lg:overflow-visible">
          {TABS.map((t) => (
            <TabsTrigger key={t.key} value={t.key} className="vs-account-nav-item w-full min-w-max justify-start gap-2 rounded-xl border border-transparent lg:min-w-0">
              <t.icon className="h-4 w-4 shrink-0" /> <span className="text-xs font-bold">{t.label}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        <div className="vs-account-content min-w-0">
          <TabsContent value="overview" className="mt-0"><OverviewTab me={me} onGo={setTab} /></TabsContent>
          <TabsContent value="bookings" className="mt-0"><BookingsTab /></TabsContent>
          <TabsContent value="wallet" className="mt-0"><WalletTab /></TabsContent>
          <TabsContent value="listings" className="mt-0"><ListingsTab /></TabsContent>
          <TabsContent value="visits" className="mt-0"><VisitsTab /></TabsContent>
          <TabsContent value="messages" className="mt-0"><MessagesTab /></TabsContent>
          <TabsContent value="favorites" className="mt-0"><FavoritesTab /></TabsContent>
          <TabsContent value="hunter" className="mt-0"><HunterTab me={me} /></TabsContent>
          <TabsContent value="activity" className="mt-0"><ActivityTab /></TabsContent>
          <TabsContent value="profile" className="mt-0"><ProfileTab me={me} /></TabsContent>
        </div>
      </Tabs>
    </div>
  );
}

// ───────────────── Overview ─────────────────
function OverviewTab({ me, onGo }: { me: NonNullable<Me>; onGo: (t: string) => void }) {
  // loading/error states kept explicit — fake «۰» stats during load or after
  // an API failure would read as «my listings were deleted» (C2 audit fix)
  const listingsQ = useQuery({
    queryKey: ["my-listings"],
    queryFn: () => api.get<{ items: MyListing[] }>("/api/me/listings"),
  });
  const notifQ = useQuery({
    queryKey: ["notifications", me.id],
    queryFn: () => api.get<{ items: { id: string; title: string; body: string; createdAt: string; link?: string | null }[]; unread: number }>("/api/notifications"),
  });
  const { data: listings } = listingsQ;
  const { data: notif } = notifQ;

  const items = listings?.items ?? [];
  const statsKnown = listingsQ.isSuccess;
  const totalViews = items.reduce((a, b) => a + b.viewCount, 0);
  const totalClicks = items.reduce((a, b) => a + (b.contactClicks ?? 0), 0);
  const avgScore = items.length ? Math.round(items.reduce((a, b) => a + (b.score?.score ?? 0), 0) / items.length) : 0;
  const published = items.filter((x) => x.status === "PUBLISHED").length;
  const pending = items.filter((x) => x.status === "PENDING").length;

  return (
    <div className="vs-account-overview space-y-5">
      {listingsQ.isError && !listings ? (
        <ErrorState
          title="آمار آگهی‌های شما بارگیری نشد"
          desc="در دریافت فهرست آگهی‌ها مشکلی پیش آمد. دوباره تلاش کنید."
          onRetry={() => void listingsQ.refetch()}
        />
      ) : !statsKnown ? (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3" role="status" aria-label="در حال دریافت آمار آگهی‌ها">
          {[1, 2, 3, 4, 5, 6].map((i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <StatCard title="آگهی‌های من" value={items.length} icon={<ListChecks className="h-5 w-5" />} tone="primary" />
          <StatCard title="منتشرشده" value={published} icon={<Eye className="h-5 w-5" />} />
          <StatCard title="در انتظار تأیید" value={pending} icon={<Clock3 className="h-5 w-5" />} tone="warning" />
          <StatCard title="مجموع بازدید" value={totalViews} icon={<Eye className="h-5 w-5" />} />
          <StatCard title="کلیک تماس" value={totalClicks} icon={<PhoneCall className="h-5 w-5" />} hint="از شماره‌ها و پیام‌ها" />
          <StatCard title="میانگین تکمیل آگهی" value={`${faNum(avgScore)}٪`} icon={<ShieldCheck className="h-5 w-5" />} hint={avgScore < 80 ? "آگهی‌های کامل‌تر بیشتر دیده می‌شوند" : "عالی"} />
        </div>
      )}

      <RecentlyViewed />

      <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-2xl border bg-card p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-black text-sm">آخرین آگهی‌ها</h3>
            <button className="text-xs text-primary hover:underline" onClick={() => onGo("listings")}>مشاهده همه</button>
          </div>
          {listingsQ.isError && !listings ? (
            <ErrorState compact title="دریافت آگهی‌ها ناموفق بود" onRetry={() => void listingsQ.refetch()} />
          ) : listingsQ.isLoading ? (
            <div className="space-y-2.5">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-14 rounded-xl" />)}</div>
          ) : items.length === 0 ? (
            <EmptyState icon={<ListChecks className="h-8 w-8" />} title="هنوز آگهی ندارید" action={<Button size="sm" asChild><Link to="/new-listing">ثبت اولین آگهی</Link></Button>} />
          ) : (
            <div className="space-y-2.5">
              {items.slice(0, 4).map((l) => (
                <div key={l.id} className="flex items-center gap-3">
                  <span className="w-14 h-12 rounded-lg bg-muted overflow-hidden shrink-0">
                    {l.image && <img src={l.image} alt={l.title} className="h-full w-full object-cover" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold line-clamp-1">{l.title}</div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">{faNum(l.viewCount)} بازدید · {l.statusLabel}</div>
                  </div>
                  <PropertyStatusBadge status={l.status} />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border bg-card p-5">
          <div className="font-black text-sm mb-3">اعلان‌های اخیر</div>
          {notifQ.isError && !notif ? (
            <ErrorState compact title="دریافت اعلان‌ها ناموفق بود" onRetry={() => void notifQ.refetch()} />
          ) : notifQ.isLoading ? (
            <div className="space-y-2.5">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-10 rounded-xl" />)}</div>
          ) : (notif?.items ?? []).length === 0 ? (
            <EmptyState icon={<Bell className="h-8 w-8" />} title="اعلانی ندارید" />
          ) : (
            <div className="space-y-2.5">
              {notif!.items.slice(0, 5).map((n) => (
                <div key={n.id} className="text-xs">
                  <div className="font-bold">{n.title}</div>
                  <div className="text-muted-foreground line-clamp-1 mt-0.5">{n.body}</div>
                  <div className="text-[10px] text-muted-foreground/70 mt-0.5">{faDateTime(n.createdAt)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ───────────────── Recently viewed ─────────────────
function RecentlyViewed() {
  const ids = useHistory((s) => s.ids);
  const clear = useHistory((s) => s.clear);
  const { data, isLoading } = useQuery({
    queryKey: ["recently-viewed", ids.slice(0, 8).join(",")],
    queryFn: () => api.get<{ items: PropertyCardT[] }>(`/api/properties?ids=${ids.slice(0, 8).join(",")}`),
    enabled: ids.length > 0,
    staleTime: 60 * 1000,
  });

  if (ids.length === 0) return null;

  return (
    <div className="rounded-2xl border bg-card p-5">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-black text-sm">بازدیدهای اخیر شما</h3>
        <button className="text-xs text-muted-foreground hover:text-red-500 transition-colors" onClick={() => clear()}>پاک کردن</button>
      </div>
      {isLoading ? (
        <div className="space-y-2">{[1, 2].map((i) => <Skeleton key={i} className="h-14 rounded-xl" />)}</div>
      ) : (data?.items ?? []).length === 0 ? (
        <p className="text-xs text-muted-foreground py-4 text-center">آگهی‌های بازدیدشده دیگر در دسترس نیستند</p>
      ) : (
        <div className="grid sm:grid-cols-2 gap-3">
          {data!.items.map((p) => (
            <Link key={p.id} to={`/property/${p.id}`} className="flex items-center gap-3 rounded-xl hover:bg-muted/60 p-2 transition-colors">
              <span className="w-14 h-12 rounded-lg bg-muted overflow-hidden shrink-0">
                {p.image && <img src={p.image} alt={p.title} loading="lazy" className="h-full w-full object-cover" />}
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-bold line-clamp-1">{p.title}</span>
                <span className="block text-[11px] text-primary font-bold mt-0.5">{priceLine(p.transactionType, p.salePrice, p.rahnAmount, p.rentAmount)}</span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────────── My listings ─────────────────
function ListingsTab() {
  const qc = useQueryClient();
  const [verifyFor, setVerifyFor] = useState<{ id: string; title: string } | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ["my-listings"],
    queryFn: () => api.get<{ items: MyListing[] }>("/api/me/listings"),
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["my-listings"] });
    qc.invalidateQueries({ queryKey: ["home"] });
  };

  const submitM = useMutation({
    mutationFn: (id: string) => api.post(`/api/properties/${id}/submit`),
    onSuccess: () => { toast.success("آگهی برای تأیید ارسال شد"); invalidate(); },
    onError: (e) => toast.error((e as Error).message),
  });
  const extendM = useMutation({
    mutationFn: (id: string) => api.post(`/api/properties/${id}/extend`),
    onSuccess: () => { toast.success("آگهی تمدید شد"); invalidate(); },
    onError: (e) => toast.error((e as Error).message),
  });
  const deleteM = useMutation({
    mutationFn: (id: string) => api.del(`/api/properties/${id}`),
    onSuccess: () => { toast.success("آگهی حذف شد"); invalidate(); },
    onError: (e) => toast.error((e as Error).message),
  });

  if (isLoading) {
    return <div className="space-y-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}</div>;
  }

  const items = data?.items ?? [];
  if (!items.length) {
    return (
      <EmptyState
        icon={<ListChecks className="h-12 w-12" />}
        title="هنوز آگهی ثبت نکرده‌اید"
        desc="ملک خود را در چند مرحله ساده ثبت کنید تا توسط هزاران جستجوگر دیده شود."
        action={<Button asChild><Link to="/new-listing"><PlusCircle className="h-4 w-4" /> ثبت آگهی جدید</Link></Button>}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-xs text-muted-foreground">{faNum(items.length)} آگهی</div>
        <a href="/api/me/listings/export" className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold hover:border-primary/40 hover:text-primary transition-colors">
          <FileDown className="h-3.5 w-3.5" /> خروجی CSV
        </a>
      </div>
      {items.map((l) => (
        <div key={l.id} className="rounded-2xl border bg-card p-4 flex flex-col md:flex-row md:items-center gap-4">
          <span className="w-full md:w-28 h-24 rounded-xl bg-muted overflow-hidden shrink-0">
            {l.image ? <img src={l.image} alt={l.title} className="h-full w-full object-cover" /> : <span className="grid place-items-center h-full text-muted-foreground text-xs">بدون تصویر</span>}
          </span>
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className={cn("border text-[10px]", LISTING_STATUS_COLORS[l.status])}>{l.statusLabel}</Badge>
              {l.isFeatured && <Badge className="bg-amber-500 text-white text-[10px] border-amber-500">ویژه</Badge>}
              {(l.verifiedKinds ?? []).map((k) => (
                <Badge key={k} className="bg-teal-600 text-white text-[10px] border-teal-600 gap-1">
                  <BadgeCheck className="h-3 w-3" /> {k}
                </Badge>
              ))}
              {(l.pendingVerifications ?? 0) > 0 && (
                <Badge className="bg-amber-100 text-amber-800 text-[10px] border-amber-200">اعتبارسنجی در بررسی</Badge>
              )}
              <span className="text-[11px] text-muted-foreground">کد: {l.code}</span>
            </div>
            <Link to={`/property/${l.id}`} className="font-bold text-sm mt-1.5 line-clamp-1 hover:text-primary transition-colors block">{l.title}</Link>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground mt-1.5">
              <span className="flex items-center gap-1"><MapPin className="h-3 w-3" /> {l.province}، {l.city}</span>
              <span className="flex items-center gap-1"><Eye className="h-3 w-3" /> {faNum(l.viewCount)} بازدید</span>
              <span className="flex items-center gap-1"><PhoneCall className="h-3 w-3" /> {faNum(l.contactClicks ?? 0)} کلیک تماس</span>
              <span>{faNum(l.visitsCount)} درخواست بازدید</span>
              {l.expiresAt && l.status === "PUBLISHED" && <span>اعتبار تا: {faDateTime(l.expiresAt)}</span>}
              <span className="font-bold text-primary">{priceLine(l.transactionType, l.salePrice, l.rahnAmount, l.rentAmount)}</span>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-32 h-1.5 rounded-full bg-muted overflow-hidden">
                <div
                  className={cn("h-full rounded-full", (l.score?.score ?? 0) >= 80 ? "bg-teal-600" : (l.score?.score ?? 0) >= 50 ? "bg-amber-500" : "bg-red-500")}
                  style={{ width: `${l.score?.score ?? 0}%` }}
                />
              </div>
              <span className="text-[10px] text-muted-foreground shrink-0">تکمیل آگهی: {faNum(l.score?.score ?? 0)}٪</span>
              {(l.score?.missing?.length ?? 0) > 0 && (
                <span className="text-[10px] text-muted-foreground line-clamp-1" title={l.score.missing.map((m) => m.label).join(" · ")}>
                  برای دیده‌شدن بهتر: {l.score.missing.slice(0, 2).map((m) => m.label).join(" · ")}{l.score.missing.length > 2 ? " …" : ""}
                </span>
              )}
            </div>
            {l.rejectionReason && (
              <p className="text-[11px] text-red-600 bg-red-50 border border-red-100 rounded-lg px-2.5 py-1.5 mt-2 leading-5">
                <ShieldAlert className="h-3.5 w-3.5 inline ml-0.5" /> دلیل رد: {l.rejectionReason}
              </p>
            )}
          </div>
          <div className="flex md:flex-col lg:flex-row flex-wrap gap-2 shrink-0">
            <Button size="sm" variant="outline" asChild><Link to={`/new-listing/${l.id}`}><Pencil className="h-3.5 w-3.5" /> ویرایش آگهی</Link></Button>
            <Button size="sm" variant="outline" onClick={() => setVerifyFor({ id: l.id, title: l.title })}>
              <ShieldCheck className="h-3.5 w-3.5" /> اعتبارسنجی
            </Button>
            {(l.status === "DRAFT" || l.status === "REJECTED" || l.status === "APPROVED") && (
              <Button size="sm" disabled={submitM.isPending} onClick={() => submitM.mutate(l.id)}><Send className="h-3.5 w-3.5" /> ارسال برای تأیید</Button>
            )}
            {(l.status === "EXPIRED" || l.status === "PUBLISHED") && (
              <Button size="sm" variant="secondary" disabled={extendM.isPending} onClick={() => extendM.mutate(l.id)}>
                <RefreshCcw className="h-3.5 w-3.5" /> تمدید
              </Button>
            )}
            {l.status !== "PUBLISHED" && (
              <Button size="sm" variant="destructive" disabled={deleteM.isPending} onClick={() => { if (window.confirm("آگهی حذف شود؟ این عمل بازگشت‌پذیر نیست.")) deleteM.mutate(l.id); }}>
                <Trash2 className="h-3.5 w-3.5" /> حذف
              </Button>
            )}
          </div>
        </div>
      ))}
      <VerificationRequestDialog target={verifyFor} onClose={() => setVerifyFor(null)} />
    </div>
  );
}

// ───────────────── Verification request dialog ─────────────────
const VERIFICATION_KIND_OPTIONS = [
  { key: "OWNER_IDENTITY", label: "احراز هویت مالک" },
  { key: "LISTING_REVIEWED", label: "بررسی اطلاعات آگهی" },
  { key: "DOCUMENTS_REVIEWED", label: "بررسی مدارک مالکیت" },
  { key: "PHYSICAL_INSPECTED", label: "بازدید حضوری ملک" },
  { key: "AVAILABILITY_CONFIRMED", label: "تأیید اخیر موجودی ملک" },
  { key: "AGENT_VERIFIED", label: "مشاور تأییدشده" },
];

function VerificationRequestDialog({ target, onClose }: { target: { id: string; title: string } | null; onClose: () => void }) {
  const [kind, setKind] = useState("OWNER_IDENTITY");
  const [evidence, setEvidence] = useState("");
  const [rows, setRows] = useState<{ items: { kind: string; kindLabel: string; status: string; statusLabel: string; note: string | null }[] } | null>(null);
  const qc = useQueryClient();

  useQuery({
    queryKey: ["my-verification", target?.id],
    queryFn: async () => {
      const r = await api.get<{ items: { kind: string; kindLabel: string; status: string; statusLabel: string; note: string | null }[] }>(`/api/properties/${target!.id}/verification`);
      setRows(r);
      return r;
    },
    enabled: !!target,
  });

  const m = useMutation({
    mutationFn: () => api.post(`/api/properties/${target!.id}/verification`, { kind, evidenceUrl: evidence.trim() || undefined }),
    onSuccess: () => {
      toast.success("درخواست اعتبارسنجی ثبت شد و در انتظار بررسی مدیران است");
      qc.invalidateQueries({ queryKey: ["my-listings"] });
      qc.invalidateQueries({ queryKey: ["my-verification"] });
      setEvidence("");
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const statusColor: Record<string, string> = {
    PENDING: "bg-amber-100 text-amber-800 border-amber-200",
    VERIFIED: "bg-teal-600 text-white border-teal-600",
    REJECTED: "bg-red-100 text-red-700 border-red-200",
    NEEDS_MORE: "bg-sky-100 text-sky-800 border-sky-200",
  };

  return (
    <Dialog open={!!target} onOpenChange={(v) => (!v ? onClose() : null)}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>درخواست اعتبارسنجی ملک</DialogTitle>
          <DialogDescription className="line-clamp-1">{target?.title}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>مورد درخواستی</Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {VERIFICATION_KIND_OPTIONS.map((k) => (
                <button
                  key={k.key}
                  onClick={() => setKind(k.key)}
                  className={cn(
                    "rounded-xl border px-3 py-2.5 text-xs font-bold text-right transition-colors",
                    kind === k.key ? "border-primary bg-primary/5 text-primary" : "hover:bg-muted"
                  )}
                >
                  {k.label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="evidence-url">لینک مدرک پیوستی (اختیاری)</Label>
            <Input id="evidence-url" dir="ltr" value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="https://…" />
          </div>
          {(rows?.items ?? []).length > 0 && (
            <div className="space-y-1.5">
              <Label>وضعیت فعلی</Label>
              <div className="space-y-1.5">
                {rows!.items.map((r) => (
                  <div key={r.kind} className="flex flex-wrap items-center gap-2 text-[11px]">
                    <Badge className={cn("text-[10px] border", statusColor[r.status])}>{r.statusLabel}</Badge>
                    <span className="font-bold">{r.kindLabel}</span>
                    {r.note && <span className="text-muted-foreground line-clamp-1">{r.note}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
          <p className="text-[10px] text-muted-foreground leading-5">
            اعتبارسنجی توسط کارشناسان ویلاسنتو انجام می‌شود و صرفاً نشان‌دهنده بررسی واقعی است؛ به‌معنای ضمانت قانونی نیست.
          </p>
          <div className="flex gap-2">
            <Button disabled={m.isPending} onClick={() => m.mutate()}>
              {m.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              ثبت درخواست
            </Button>
            <Button variant="outline" onClick={onClose}>انصراف</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────── Visits ─────────────────
/** Module-scope card (was defined inside VisitsTab's render → full remount on
 *  every parent state change, losing keyboard focus — P5 audit fix). */
function VisitCard({ v, isIncoming, onDetail, onStatus, statusPending }: {
  v: VisitT; isIncoming?: boolean;
  onDetail: (v: VisitT) => void;
  onStatus: (p: { id: string; status: string }) => void;
  statusPending: boolean;
}) {
  return (
    <div className="rounded-2xl border bg-card p-4 flex items-center gap-3">
      <span className="w-16 h-14 rounded-lg bg-muted overflow-hidden shrink-0">
        {v.property.image && <img src={v.property.image} alt={v.property.title} className="h-full w-full object-cover" />}
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge className={cn("border text-[10px]", VISIT_STATUS_COLORS[v.status])}>{VISIT_STATUS_LABELS[v.status] ?? v.statusLabel}</Badge>
          <span className="text-[10px] text-muted-foreground">کد: {v.code}</span>
        </div>
        <Link to={`/property/${v.property.id}`} className="text-xs font-bold line-clamp-1 mt-1 block hover:text-primary">{v.property.title}</Link>
        <div className="text-[11px] text-muted-foreground mt-1 flex flex-wrap gap-x-3">
          <span>{isIncoming ? `متقاضی: ${v.name} · ${faNum(v.phone)}` : `کد رهگیری: ${v.code}`}</span>
          {v.preferredAt && <span className="flex items-center gap-1"><CalendarClock className="h-3 w-3" /> {faDateTime(v.preferredAt)}</span>}
          <span>ثبت: {faDateTime(v.createdAt)}</span>
        </div>
      </div>
      <div className="flex flex-col gap-1.5 shrink-0">
        <Button size="sm" variant="ghost" onClick={() => onDetail(v)}>جزئیات</Button>
        {isIncoming && v.status === "NEW" && (
          <Button size="sm" variant="secondary" disabled={statusPending} onClick={() => onStatus({ id: v.id, status: "IN_PROGRESS" })}>شروع پیگیری</Button>
        )}
        {isIncoming && v.status === "IN_PROGRESS" && (
          <Button size="sm" disabled={statusPending} onClick={() => onStatus({ id: v.id, status: "DONE" })}>انجام شد</Button>
        )}
      </div>
    </div>
  );
}

function VisitsTab() {
  const qc = useQueryClient();
  const [detail, setDetail] = useState<VisitT | null>(null);
  const mine = useQuery({
    queryKey: ["my-visits"],
    queryFn: () => api.get<{ items: VisitT[] }>("/api/visits?scope=mine"),
  });
  const incoming = useQuery({
    queryKey: ["incoming-visits"],
    queryFn: () => api.get<{ items: VisitT[] }>("/api/visits?scope=incoming"),
  });

  const statusM = useMutation({
    mutationFn: (p: { id: string; status: string }) => api.patch("/api/visits", p),
    onSuccess: () => {
      toast.success("وضعیت به‌روزرسانی شد");
      qc.invalidateQueries({ queryKey: ["my-visits"] });
      qc.invalidateQueries({ queryKey: ["incoming-visits"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const hasIncoming = (incoming.data?.items.length ?? 0) > 0;

  return (
    <div className="space-y-6">
      {(hasIncoming || incoming.isError) && (
        <section>
          <h3 className="font-black text-sm mb-3">درخواست‌های دریافتی برای املاک من</h3>
          {incoming.isError && !incoming.data ? (
            <ErrorState compact title="دریافت درخواست‌های دریافتی ناموفق بود" onRetry={() => void incoming.refetch()} />
          ) : (
            <div className="space-y-3">
              {incoming.data!.items.map((v) => (
                <VisitCard key={v.id} v={v} isIncoming onDetail={setDetail} onStatus={(p) => statusM.mutate(p)} statusPending={statusM.isPending} />
              ))}
            </div>
          )}
        </section>
      )}
      <section>
        <h3 className="font-black text-sm mb-3">درخواست‌های من</h3>
        {mine.isError && !mine.data ? (
          <ErrorState title="درخواست‌های بازدید شما بارگیری نشد" onRetry={() => void mine.refetch()} />
        ) : mine.isLoading ? (
          <div className="space-y-3">{[1, 2].map((i) => <Skeleton key={i} className="h-20 rounded-2xl" />)}</div>
        ) : (mine.data?.items.length ?? 0) === 0 ? (
          <EmptyState icon={<CalendarClock className="h-10 w-10" />} title="درخواست بازدیدی ثبت نکرده‌اید" desc="در صفحه هر ملک دکمه «درخواست بازدید» را بزنید." />
        ) : (
          <div className="space-y-3">
            {mine.data!.items.map((v) => (
              <VisitCard key={v.id} v={v} onDetail={setDetail} onStatus={(p) => statusM.mutate(p)} statusPending={statusM.isPending} />
            ))}
          </div>
        )}
      </section>

      {/* detail dialog with tracking history */}
      <Dialog open={!!detail} onOpenChange={(v) => !v && setDetail(null)}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle>پیگیری درخواست {detail?.code}</DialogTitle>
            <DialogDescription className="line-clamp-1">{detail?.property.title}</DialogDescription>
          </DialogHeader>
          {detail && (
            <div className="space-y-3">
              <div className="rounded-xl bg-muted/60 p-3 text-xs space-y-1.5">
                <div>وضعیت فعلی: <b>{VISIT_STATUS_LABELS[detail.status] ?? detail.status}</b></div>
                {detail.assignedTo && <div>مشاور پیگیری‌کننده: <b>{typeof detail.assignedTo === "string" ? detail.assignedTo : detail.assignedTo.name}</b></div>}
                {detail.adminNote && <div className="text-muted-foreground leading-5">یادداشت: {detail.adminNote}</div>}
              </div>
              <div className="space-y-2">
                <h4 className="text-xs font-black">تاریخچه پیگیری</h4>
                {(detail.events ?? []).map((e, i) => (
                  <div key={i} className="flex items-start gap-2 text-[11px]">
                    <span className="rounded-full bg-primary/10 text-primary w-5 h-5 grid place-items-center shrink-0 mt-0.5">{faNum(i + 1)}</span>
                    <div>
                      <div className="font-bold">
                        {e.type === "CREATED" ? "ثبت درخواست" : e.type === "ASSIGN" ? "تخصیص به مشاور" : `تغییر وضعیت به «${VISIT_STATUS_LABELS[e.toStatus ?? ""] ?? e.toStatus}»`}
                        {e.message ? ` — ${e.message}` : ""}
                      </div>
                      <div className="text-muted-foreground">{faDateTime(e.createdAt)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ───────────────── Messages ─────────────────
function MessagesTab() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["conversations"],
    queryFn: () => api.get<{ items: { id: string; property: { id: string; title: string; image: string | null }; other: { id: string; name: string; phone: string }; lastMessage: { text: string; createdAt: string; senderId: string } | null; lastMessageAt: string }[] }>("/api/messages"),
  });
  if (isError && !data) return <ErrorState title="گفت‌وگوها بارگیری نشدند" onRetry={() => void refetch()} />;
  if (isLoading) return <div className="space-y-3">{[1, 2].map((i) => <Skeleton key={i} className="h-20 rounded-2xl" />)}</div>;
  const items = data?.items ?? [];
  if (!items.length) {
    return <EmptyState icon={<MessagesSquare className="h-10 w-10" />} title="گفت‌وگویی ندارید" desc="با دکمه «ارسال پیام» در صفحه هر ملک، گفت‌وگو را شروع کنید." />;
  }
  return (
    <div className="space-y-3">
      {items.map((c) => (
        <div key={c.id} className="rounded-2xl border bg-card p-4 flex items-center gap-3">
          <span className="w-14 h-14 rounded-lg bg-muted overflow-hidden shrink-0">
            {c.property.image && <img src={c.property.image} alt={c.property.title} className="h-full w-full object-cover" />}
          </span>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-bold line-clamp-1">{c.property.title}</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">{c.other.name}</div>
            {c.lastMessage && <div className="text-xs mt-1 line-clamp-1 text-foreground/80">{c.lastMessage.text}</div>}
          </div>
          <div className="text-left shrink-0">
            <div className="text-[10px] text-muted-foreground">{faDateTime(c.lastMessageAt)}</div>
            <Button size="sm" variant="outline" className="mt-1.5" onClick={() => navigate(`/account/messages/${c.id}`)}>مشاهده گفت‌وگو</Button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ConversationView({ id }: { id: string }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["conversation", id],
    queryFn: () => api.get<{ conversation: { id: string; propertyId: string }; messages: { id: string; text: string; senderId: string; createdAt: string }[] }>(`/api/messages/${id}`),
    refetchInterval: 8000,
  });
  const { me } = useAuth();
  const send = useMutation({
    mutationFn: () => api.post("/api/messages", { conversationId: id, text }),
    onSuccess: () => { setText(""); qc.invalidateQueries({ queryKey: ["conversation", id] }); },
    onError: (e) => toast.error((e as Error).message),
  });

  useSeo({ title: "گفت‌وگو | ویلاسنتو", noIndex: true });

  if (isError && !data) return <div className="max-w-2xl mx-auto px-4 py-10"><ErrorState title="گفت‌وگو بارگیری نشد" onRetry={() => void refetch()} /></div>;
  if (isLoading) return <div className="max-w-2xl mx-auto px-4 py-10"><Skeleton className="h-64 rounded-2xl" /></div>;

  return (
    <div className="max-w-2xl mx-auto px-4 py-6">
      <Button variant="ghost" size="sm" className="mb-3" onClick={() => navigate("/account/messages")}>
        <ChevronLeft className="h-4 w-4" /> بازگشت به پیام‌ها
      </Button>
      <div className="rounded-2xl border bg-card divide-y max-h-[60vh] overflow-y-auto scrollbar-thin">
        {(data?.messages ?? []).map((m) => (
          <div key={m.id} className={cn("p-3 text-sm leading-6", m.senderId === me?.id ? "bg-primary/5" : "")}>
            <div className="text-[10px] text-muted-foreground mb-1">{m.senderId === me?.id ? "شما" : "طرف مقابل"} · {faDateTime(m.createdAt)}</div>
            {m.text}
          </div>
        ))}
        {!data?.messages.length && <div className="p-6 text-center text-sm text-muted-foreground">پیامی نیست؛ اولین پیام بفرستید</div>}
      </div>
      <div className="flex gap-2 mt-3">
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="پیام…" onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) send.mutate(); }} />
        <Button disabled={!text.trim() || send.isPending} onClick={() => send.mutate()} aria-label="ارسال"><Send className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

// ───────────────── Favorites ─────────────────
export function FavoritesView() {
  const qc = useQueryClient();
  const { data: favoriteItems = [], isLoading, isError, error, refetch } = useFavoriteItems();

  useSeo({ title: "علاقه‌مندی‌ها | ویلاسنتو", noIndex: true });

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <h1 className="text-xl font-black mb-5">علاقه‌مندی‌های من</h1>
      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-64 rounded-2xl" />)}
        </div>
      ) : isError ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-center space-y-3">
          <p className="text-sm font-bold text-red-800">دریافت علاقه‌مندی‌ها ناموفق بود</p>
          <p className="text-xs text-red-700">{error instanceof Error ? error.message : "خطای ارتباط با سرور"}</p>
          <Button variant="outline" onClick={() => void refetch()}>تلاش مجدد</Button>
        </div>
      ) : favoriteItems.length === 0 ? (
        <EmptyState icon={<Heart className="h-12 w-12" />} title="لیست علاقه‌مندی خالی است" desc="با زدن آیکن قلب در صفحه هر ملک آن را اینجا ذخیره کنید." action={<Button asChild><Link to="/search">جستجوی املاک</Link></Button>} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {favoriteItems.map((p) => <PropertyCard key={p.id} p={p} />)}
        </div>
      )}
    </div>
  );
}

function FavoritesTab() { navigate("/favorites"); return null; }

// ───────────────── Activity ─────────────────
function ActivityTab() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["my-activity"],
    queryFn: () => api.get<{ items: { id: string; action: string; entity: string; entityId: string | null; createdAt: string; meta: string | null }[] }>("/api/me/activity"),
  });
  const ACTION_LABELS: Record<string, string> = {
    AUTH_LOGIN: "ورود به حساب", AUTH_LOGIN_PASSWORD: "ورود با رمز عبور", AUTH_OTP_REQUEST: "درخواست کد ورود",
    PASSWORD_SET: "تنظیم رمز عبور", PASSWORD_CHANGE: "تغییر رمز عبور", PASSWORD_RESET: "بازیابی رمز عبور",
    LISTING_SUBMIT: "ارسال آگهی برای تأیید", LISTING_DRAFT: "ذخیره پیش‌نویس آگهی",
    LISTING_UPDATE: "ویرایش آگهی", LISTING_RESUBMIT: "ارسال مجدد آگهی", LISTING_DELETE: "حذف آگهی",
    LISTING_EXTEND: "تمدید آگهی", LISTING_PUBLISHED: "آگهی منتشر شد", LISTING_REJECTED: "آگهی رد شد",
    LISTING_REPORT: "گزارش آگهی", VISIT_REQUEST: "ثبت درخواست بازدید",
    VISIT_STATUS: "به‌روزرسانی درخواست بازدید", FAVORITE_TOGGLE: "تغییر علاقه‌مندی",
    CONTACT_MESSAGE: "ارسال پیام تماس", SETTINGS_UPDATE: "به‌روزرسانی تنظیمات",
  };
  return (
    <div className="rounded-2xl border bg-card divide-y">
      {isError && !data ? (
        <ErrorState title="فعالیت‌های اخیر بارگیری نشد" onRetry={() => void refetch()} />
      ) : isLoading ? (
        <div role="status" aria-label="در حال دریافت فعالیت‌ها" className="space-y-1">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-12 rounded-xl" />)}</div>
      ) : (data?.items ?? []).length === 0 ? (
        <EmptyState icon={<History className="h-10 w-10" />} title="فعالیتی ثبت نشده" />
      ) : (
        data!.items.map((a) => (
          <div key={a.id} className="p-4 flex items-center justify-between gap-3 text-sm">
            <div>
              <div className="font-bold">{ACTION_LABELS[a.action] ?? a.action}</div>
              <div className="text-[11px] text-muted-foreground mt-0.5">{a.entity}{a.entityId ? ` · ${a.entityId.slice(-6)}` : ""}</div>
            </div>
            <span className="text-[11px] text-muted-foreground shrink-0">{faDateTime(a.createdAt)}</span>
          </div>
        ))
      )}
    </div>
  );
}

// ───────────────── Profile & security ─────────────────
function ProfileTab({ me }: { me: NonNullable<Me> }) {
  const { setMe } = useAuth();
  const qc = useQueryClient();
  const [fullName, setFullName] = useState(me.fullName ?? "");
  const [email, setEmail] = useState(me.email ?? "");
  const [nationalId, setNationalId] = useState(me.nationalId ?? "");
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [pw2, setPw2] = useState("");

  const profileM = useMutation({
    mutationFn: () => api.post<{ user: NonNullable<Me> }>("/api/auth/profile", { fullName, email, nationalId }),
    onSuccess: (res) => { setMe(res.user); toast.success("پروفایل به‌روزرسانی شد"); qc.invalidateQueries({ queryKey: ["my-activity"] }); },
    onError: (e) => toast.error((e as Error).message),
  });

  const setPwM = useMutation({
    mutationFn: (newPassword: string) => api.post("/api/auth/set-password", { newPassword }),
    onSuccess: () => { toast.success("رمز عبور تنظیم شد؛ از این پس می‌توانید با رمز وارد شوید"); setCurrentPw(""); setNewPw(""); setPw2(""); qc.invalidateQueries({ queryKey: ["me"] }); window.location.reload(); },
    onError: (e) => toast.error((e as Error).message),
  });

  const changePwM = useMutation({
    mutationFn: () => api.post("/api/auth/change-password", { currentPassword: currentPw, newPassword: newPw }),
    onSuccess: () => { toast.success("رمز عبور تغییر کرد"); setCurrentPw(""); setNewPw(""); setPw2(""); },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="grid md:grid-cols-2 gap-5">
      <div className="rounded-2xl border bg-card p-5 space-y-4">
        <h3 className="font-black text-sm flex items-center gap-2"><UserRound className="h-4 w-4 text-primary" /> اطلاعات پروفایل</h3>
        <div className="space-y-1.5">
          <Label htmlFor="pf-name">نام و نام خانوادگی</Label>
          <Input id="pf-name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pf-phone">شماره موبایل <span className="text-[10px] text-muted-foreground">(غیرقابل تغییر — شناسه حساب)</span></Label>
          <Input id="pf-phone" value={faNum(me.phone)} disabled dir="ltr" className="text-left" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pf-email">ایمیل</Label>
          <Input id="pf-email" type="email" dir="ltr" className="text-left" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pf-nid">کد ملی</Label>
          <Input id="pf-nid" inputMode="numeric" dir="ltr" className="text-left" value={nationalId} onChange={(e) => setNationalId(e.target.value.replace(/\D/g, "").slice(0, 10))} />
        </div>
        <Button disabled={profileM.isPending} onClick={() => profileM.mutate()}>
          {profileM.isPending && <Loader2 className="h-4 w-4 animate-spin" />} ذخیره تغییرات
        </Button>
      </div>

      <div className="rounded-2xl border bg-card p-5 space-y-4">
        <h3 className="font-black text-sm flex items-center gap-2"><KeyRound className="h-4 w-4 text-primary" /> امنیت — رمز عبور</h3>
        {me.hasPassword ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="cur-pw">رمز عبور فعلی</Label>
              <Input id="cur-pw" type="password" dir="ltr" className="text-left" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-pw1">رمز عبور جدید</Label>
              <Input id="new-pw1" type="password" dir="ltr" className="text-left" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-pw2">تکرار رمز جدید</Label>
              <Input id="new-pw2" type="password" dir="ltr" className="text-left" value={pw2} onChange={(e) => setPw2(e.target.value)} />
            </div>
            <Button
              disabled={changePwM.isPending || !currentPw || newPw.length < 6 || newPw !== pw2}
              onClick={() => changePwM.mutate()}
            >
              {changePwM.isPending && <Loader2 className="h-4 w-4 animate-spin" />} تغییر رمز عبور
            </Button>
            {newPw !== pw2 && <p className="text-xs text-red-600">تکرار رمز با رمز جدید یکسان نیست</p>}
          </>
        ) : (
          <>
            <p className="text-xs text-muted-foreground leading-6 bg-muted/60 rounded-xl p-3">
              هنوز رمز عبوری برای حساب شما تنظیم نشده است. با تنظیم رمز می‌توانید علاوه بر کد پیامکی، با رمز عبور وارد شوید.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="set-pw">رمز عبور جدید (حداقل ۶ نویسه)</Label>
              <Input id="set-pw" type="password" dir="ltr" className="text-left" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
            </div>
            <Button disabled={setPwM.isPending || newPw.length < 6} onClick={() => setPwM.mutate(newPw)}>
              {setPwM.isPending && <Loader2 className="h-4 w-4 animate-spin" />} تنظیم رمز عبور
            </Button>
          </>
        )}
        <div className="text-[11px] text-muted-foreground leading-5 rounded-xl border p-3 flex items-start gap-2">
          <Smartphone className="h-4 w-4 shrink-0 mt-0.5" />
          ورود دومرحله‌ای پیامکی (OTP) برای همه حساب‌ها فعال است؛ شماره موبایل شما شناسه اصلی حساب است.
        </div>
      </div>
    </div>
  );
}

// ───────────────── Hunter (شکارچی ملک + بازار معکوس) ─────────────────
type SavedSearchItem = {
  id: string; name: string; queryUrl: string; summary: string;
  lastCount: number; lastRunAt: string; createdAt: string;
};
type MyReqOffer = {
  id: string; status: string; message: string; createdAt: string; offerer: string;
  property: { id: string; code: string; title: string; url: string; price: string; image: string | null };
};
type MyReqItem = {
  id: string; name: string; transactionTypeLabel: string; propertyTypeLabel: string;
  city: string | null; region: string | null; statusLabel: string;
  minPrice: number | null; maxPrice: number | null;
  description: string; createdAt: string; offersCount: number;
  offers?: MyReqOffer[];
};
type LoyaltyT = {
  code: string; balance: number; referredCount: number; earnedTotal: number;
  ledger: { id: string; amount: number; kind: string; note: string | null; createdAt: string }[];
};

type OpenReqItem = {
  id: string; name: string; transactionTypeLabel: string; propertyTypeLabel: string;
  city: string | null; region: string | null; minPrice: number | null; maxPrice: number | null;
  minSize: number | null; minBedrooms: number | null; description: string;
  offersCount: number; createdAt: string;
};

function HunterTab({ me }: { me: NonNullable<Me> }) {
  const qc = useQueryClient();
  const { data: saved, isLoading: savedLoading } = useQuery({
    queryKey: ["saved-searches"],
    queryFn: () => api.get<{ items: SavedSearchItem[] }>("/api/me/saved-searches"),
  });
  const { data: mine, isLoading: mineLoading } = useQuery({
    queryKey: ["my-requests"],
    queryFn: () => api.get<{ items: MyReqItem[] }>("/api/me/requests"),
  });
  const isListingUser = me.role === "OWNER" || me.role === "AGENT" || me.role === "ADMIN" || me.role === "SUPER_ADMIN";
  const { data: openReqs } = useQuery({
    queryKey: ["open-requests"],
    queryFn: () => api.get<{ items: OpenReqItem[] }>("/api/requests?pageSize=12"),
    enabled: isListingUser,
  });
  const { data: listings } = useQuery({
    queryKey: ["my-listings"],
    queryFn: () => api.get<{ items: MyListing[] }>("/api/me/listings"),
    enabled: isListingUser,
  });

  const loyalty = useQuery({
    queryKey: ["my-loyalty"],
    queryFn: () => api.get<LoyaltyT>("/api/me/loyalty"),
  });

  const digest = useQuery({
    queryKey: ["bot-digest"],
    queryFn: () => api.get<{ items: { id: string; provider: string; chatTitle: string | null; digestOptIn: boolean }[] }>("/api/me/bot-digest"),
  });

  const digestToggle = useMutation({
    mutationFn: (v: { digestOptIn: boolean; bindingId?: string }) =>
      api.post("/api/me/bot-digest", v),
    onSuccess: () => {
      toast.success("تنظیم گزارش هفتگی ذخیره شد");
      qc.invalidateQueries({ queryKey: ["bot-digest"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const delSearch = useMutation({
    mutationFn: (id: string) => api.del(`/api/me/saved-searches/${id}`),
    onSuccess: () => { toast.success("حذف شد"); qc.invalidateQueries({ queryKey: ["saved-searches"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const respondOffer = useMutation({
    mutationFn: (v: { requestId: string; offerId: string; action: "ACCEPT" | "REJECT" }) =>
      api.post(`/api/requests/${v.requestId}/offers`, { offerId: v.offerId, action: v.action }),
    onSuccess: () => { toast.success("ثبت شد"); qc.invalidateQueries({ queryKey: ["my-requests"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const [offerTarget, setOfferTarget] = useState<OpenReqItem | null>(null);
  const publishable = (listings?.items ?? []).filter((l) => l.status === "PUBLISHED");

  return (
    <div className="space-y-8">
      {/* جست‌وجوهای ذخیره‌شده */}
      <section>
        <h2 className="mb-3 flex items-center gap-2 text-base font-bold"><BookmarkPlus className="h-4 w-4" /> جست‌وجوهای ذخیره‌شده (شکارچی ملک)</h2>
        {savedLoading ? (
          <div className="h-20 animate-pulse rounded-xl bg-muted" />
        ) : !saved || saved.items.length === 0 ? (
          <EmptyState icon={<Target className="h-8 w-8" />} title="هنوز جست‌وجویی ذخیره نکرده‌اید"
            desc="در صفحهٔ جست‌وجو، فیلترها را تنظیم و «ذخیره جست‌وجو» را بزنید؛ آگهی‌های تازهٔ هم‌خوان را همین‌جا و با اعلان دنبال می‌کنید." />
        ) : (
          <div className="grid gap-2 md:grid-cols-2">
            {saved.items.map((it) => (
              <div key={it.id} className="flex items-center justify-between gap-3 rounded-xl border bg-card p-3">
                <div className="min-w-0">
                  <div className="truncate font-semibold">{it.name}</div>
                  <div className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{it.summary}</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    آخرین بررسی: {faDateTime(it.lastRunAt)} · {faNum(it.lastCount)} آگهی تازه
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button size="sm" variant="outline" onClick={() => { window.location.hash = "#/search" + it.queryUrl; }}>
                    مشاهده
                  </Button>
                  <Button size="sm" variant="ghost" aria-label="حذف" onClick={() => delSearch.mutate(it.id)}>
                    <TrashIcon className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* درخواست‌های من + پیشنهادها */}
      <section>
        <h2 className="mb-3 flex items-center gap-2 text-base font-bold"><HandshakeIcon className="h-4 w-4" /> درخواست‌های من در بازار معکوس</h2>
        {mineLoading ? (
          <div className="h-20 animate-pulse rounded-xl bg-muted" />
        ) : !mine || mine.items.length === 0 ? (
          <EmptyState icon={<HandshakeIcon className="h-8 w-8" />} title="درخواستی ثبت نکرده‌اید"
            desc="از صفحهٔ «بازار معکوس» درخواست ملک ثبت کنید تا مالکان و مشاوران ملک هم‌خوان را معرفی کنند." />
        ) : (
          <div className="space-y-3">
            {mine.items.map((r) => (
              <div key={r.id} className="rounded-xl border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-2 text-xs">
                    <Badge variant="secondary">{r.propertyTypeLabel}</Badge>
                    <Badge variant="outline">{r.transactionTypeLabel}</Badge>
                    <Badge variant={r.statusLabel === "باز" ? "default" : "outline"}>{r.statusLabel}</Badge>
                  </div>
                  <span className="text-xs text-muted-foreground">{faDateTime(r.createdAt)}</span>
                </div>
                <div className="mt-2 text-sm">
                  {(r.minPrice != null || r.maxPrice != null)
                    ? `${r.minPrice != null ? "از " + shortMoney(r.minPrice) : ""}${r.minPrice != null && r.maxPrice != null ? " " : ""}${r.maxPrice != null ? "تا " + shortMoney(r.maxPrice) : ""}`
                    : "بدون سقف قیمت"}
                  {r.city ? ` · ${r.city}${r.region ? " — " + r.region : ""}` : ""}
                </div>
                {r.description && <p className="mt-1 text-xs text-muted-foreground">{r.description}</p>}
                {(r.offers?.length ?? 0) > 0 && (
                  <div className="mt-3 space-y-2 border-t pt-3">
                    {r.offers!.map((o) => (
                      <div key={o.id} className="rounded-lg bg-muted/40 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <a href={"/#" + o.property.url} className="text-sm font-medium hover:underline">{o.property.title}</a>
                          <span className="text-xs font-semibold">{o.property.price}</span>
                        </div>
                        <div className="mt-2 flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">{o.offerer} · {faDateTime(o.createdAt)}</span>
                          {o.status === "SENT" ? (
                            <div className="flex gap-1">
                              <Button size="sm" disabled={respondOffer.isPending} onClick={() => respondOffer.mutate({ requestId: r.id, offerId: o.id, action: "ACCEPT" })}>پذیرش</Button>
                              <Button size="sm" variant="outline" disabled={respondOffer.isPending} onClick={() => respondOffer.mutate({ requestId: r.id, offerId: o.id, action: "REJECT" })}>رد</Button>
                            </div>
                          ) : (
                            <Badge variant={o.status === "ACCEPTED" ? "default" : "outline"}>{o.status === "ACCEPTED" ? "پذیرفته‌شده" : "ردشده"}</Badge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* وفاداری و کد معرفی */}
      <section>
        <h2 className="mb-3 flex items-center gap-2 text-base font-bold"><Gift className="h-4 w-4" /> کد معرفی و اعتبار وفاداری</h2>
        {loyalty.data && (
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-xl border bg-card p-4">
              <div className="text-xs text-muted-foreground">کد معرفی شما</div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span dir="ltr" className="text-lg font-black tracking-wider">{loyalty.data.code}</span>
                <Button size="sm" variant="outline" onClick={() => {
                  const url = `${window.location.origin}/#/account?ref=${loyalty.data!.code}`;
                  navigator.clipboard.writeText(`با کد ${loyalty.data!.code} در ویلاسنتو ثبت‌نام کن: ${url}`).then(() => toast.success("متن معرفی کپی شد")).catch(() => toast.error("کپی ناموفق بود"));
                }}>کپی</Button>
              </div>
              <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
                این کد را در فرم ثبت‌نام وارد کنید یا برای دوستانتان بفرستید؛ با تکمیل نخستین رزروِ هر کاربر معرفی‌شده، اعتبار هدیه به حساب شما اضافه می‌شود.
              </p>
            </div>
            <div className="rounded-xl border bg-card p-4 text-center">
              <div className="text-xs text-muted-foreground">اعتبار فعلی</div>
              <div className="mt-1 text-xl font-black">{money(loyalty.data.balance)} تومان</div>
              <div className="mt-1 text-[11px] text-muted-foreground">مجموع دریافتی: {money(loyalty.data.earnedTotal)}</div>
            </div>
            <div className="rounded-xl border bg-card p-4">
              <div className="text-xs text-muted-foreground">کاربران معرفی‌شده: {faNum(loyalty.data.referredCount)}</div>
              <div className="mt-2 max-h-28 overflow-y-auto text-[11px] leading-5">
                {loyalty.data.ledger.length === 0 ? (
                  <span className="text-muted-foreground">هنوز تراکنشی ثبت نشده است.</span>
                ) : loyalty.data.ledger.map((l) => (
                  <div key={l.id} className="flex items-center justify-between border-b py-1 last:border-0">
                    <span className="line-clamp-1 text-muted-foreground">{l.note ?? l.kind}</span>
                    <span className={cn("font-bold", l.amount > 0 ? "text-emerald-600" : "text-muted-foreground")}>
                      {l.amount > 0 ? "+" : ""}{l.amount === 0 ? "—" : money(l.amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* گزارش هفتگی ربات (فقط با رضایت شما) */}
      <section>
        <h2 className="mb-3 flex items-center gap-2 text-base font-bold"><Mail className="h-4 w-4" /> گزارش هفتگی در ربات</h2>
        {digest.data && digest.data.items.length > 0 ? (
          <div className="space-y-2">
            {digest.data.items.map((b) => (
              <div key={b.id} className="flex items-center justify-between rounded-xl border bg-card p-3">
                <div>
                  <div className="text-sm font-semibold">ربات {b.provider === "BALE" ? "بله" : "تلگرام"} {b.chatTitle ? `— ${b.chatTitle}` : ""}</div>
                  <div className="text-[11px] text-muted-foreground">خلاصهٔ هفتگی جست‌وجوها و آمار آگهی‌های شما، فقط شنبه‌ها</div>
                </div>
                <Button
                  size="sm"
                  variant={b.digestOptIn ? "default" : "outline"}
                  disabled={digestToggle.isPending}
                  onClick={() => digestToggle.mutate({ digestOptIn: !b.digestOptIn, bindingId: b.id })}
                >
                  {b.digestOptIn ? "فعال" : "غیرفعال"}
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            برای دریافت گزارش هفتگی، ابتدا در پنل مدیریت ربات‌ها «اتصال حساب مدیر» را انجام دهید تا چت شما متصل شود.
          </p>
        )}
      </section>

      {/* برای مالک/مشاور: درخواست‌های باز و معرفی ملک */}
      {isListingUser && (
        <section>
          <h2 className="mb-3 flex items-center gap-2 text-base font-bold"><Target className="h-4 w-4" /> درخواست‌های باز مشتریان</h2>
          <p className="mb-3 text-xs text-muted-foreground">
            درخواست‌هایی که مشتریان ثبت کرده‌اند؛ اگر یکی از آگهی‌های منتشرشدهٔ شما هم‌خوان است، معرفی کنید.
          </p>
          {!openReqs || openReqs.items.length === 0 ? (
            <EmptyState icon={<Target className="h-8 w-8" />} title="درخواست بازی ثبت نشده است" />
          ) : (
            <div className="grid gap-2 md:grid-cols-2">
              {openReqs.items.map((r) => (
                <div key={r.id} className="rounded-xl border bg-card p-3">
                  <div className="flex flex-wrap gap-2 text-xs">
                    <Badge variant="secondary">{r.propertyTypeLabel}</Badge>
                    <Badge variant="outline">{r.transactionTypeLabel}</Badge>
                    {r.city && <span className="text-muted-foreground">{r.city}</span>}
                  </div>
                  <div className="mt-2 text-sm font-semibold">
                    {(r.minPrice != null || r.maxPrice != null)
                      ? `${r.minPrice != null ? "از " + shortMoney(r.minPrice) : ""}${r.minPrice != null && r.maxPrice != null ? " " : ""}${r.maxPrice != null ? "تا " + shortMoney(r.maxPrice) : ""}`
                      : "بدون سقف قیمت"}
                    {r.minBedrooms ? ` · ${faNum(r.minBedrooms)}+ خوابه` : ""}
                    {r.minSize ? ` · ${faNum(r.minSize)}+ متر` : ""}
                  </div>
                  {r.description && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{r.description}</p>}
                  <Button size="sm" variant="outline" className="mt-2" onClick={() => setOfferTarget(r)}>
                    <HandshakeIcon className="ml-1 h-3 w-3" /> معرفی ملک هم‌خوان
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <OfferDialog
        request={offerTarget}
        onClose={() => setOfferTarget(null)}
        listings={publishable.map((l) => ({ id: l.id, title: l.title, code: l.code }))}
      />
    </div>
  );
}

function OfferDialog({ request, onClose, listings }: {
  request: OpenReqItem | null;
  onClose: () => void;
  listings: { id: string; title: string; code: string }[];
}) {
  const qc = useQueryClient();
  const [propertyId, setPropertyId] = useState("");
  const [message, setMessage] = useState("");
  const offer = useMutation({
    mutationFn: () => api.post(`/api/requests/${request!.id}/offers`, { propertyId, message }),
    onSuccess: () => {
      toast.success("ملک معرفی شد؛ درخواست‌دهنده مطلع می‌شود");
      qc.invalidateQueries({ queryKey: ["open-requests"] });
      onClose();
      setPropertyId(""); setMessage("");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={!!request} onOpenChange={(v) => (!v ? onClose() : null)}>
      <DialogContent className="sm:max-w-md" dir="rtl">
        <DialogHeader>
          <DialogTitle>معرفی ملک هم‌خوان</DialogTitle>
          <DialogDescription>
            {request ? `${request.propertyTypeLabel} — ${request.transactionTypeLabel}${request.city ? " در " + request.city : ""}` : ""}
          </DialogDescription>
        </DialogHeader>
        {listings.length === 0 ? (
          <p className="text-sm text-muted-foreground">آگهی منتشرشده‌ای ندارید؛ ابتدا یک آگهی را منتشر کنید.</p>
        ) : (
          <div className="grid gap-3">
            <div className="grid gap-1">
              <Label htmlFor="of-prop">انتخاب آگهی</Label>
              <Select value={propertyId} onValueChange={setPropertyId}>
                <SelectTrigger id="of-prop"><SelectValue placeholder="یکی از آگهی‌های منتشرشدهٔ شما" /></SelectTrigger>
                <SelectContent>
                  {listings.map((l) => (
                    <SelectItem key={l.id} value={l.id}>{l.title} ({l.code})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="of-msg">پیام کوتاه (اختیاری)</Label>
              <Input id="of-msg" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="مثلاً: سند تک‌برگ، دسترسی خوب" />
            </div>
            <Button disabled={offer.isPending || !propertyId} onClick={() => offer.mutate()}>معرفی ملک</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
