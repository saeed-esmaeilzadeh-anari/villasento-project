"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { navigate } from "@/lib/router";
import { useAuth } from "@/lib/store";
import { useSeo } from "@/lib/seo";
import { faNum, faDateTime } from "@/lib/fa";
import { StatCard, EmptyState } from "@/components/site/misc";
import { Button } from "@/components/ui/button";
import {
  LayoutDashboard, ListChecks, Users, Briefcase, CalendarClock, MessagesSquare, Headset,
  Newspaper, Settings, ScrollText, Download, ShieldCheck, Eye, PlusCircle, UserPlus, MapPin, CreditCard,
  MessageSquare, Phone, Activity, TrendingUp, Megaphone, UserRound, Radar, AlertTriangle, RefreshCcw,
  PanelRightClose, PanelRightOpen, ChevronLeft,
} from "lucide-react";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
  PieChart, Pie, Cell, Legend,
} from "recharts";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { ListingsSection } from "./admin/Listings";
import { UsersSection } from "./admin/Users";
import { AgentsSection } from "./admin/Agents";
import { RequestsSection } from "./admin/Requests";
import { CmsSection } from "./admin/Cms";
import { RegionsSection } from "./admin/Regions";
import { SettingsSection } from "./admin/Settings";
import { AuditSection } from "./admin/Audit";
import { SupportSection } from "./admin/Support";
import { CommsSection } from "./admin/Comms";
import { RetargetingSection } from "./admin/Retargeting";
import { LeadCrawlerSection } from "./admin/LeadCrawler";
import { TrustSection } from "./admin/Trust";
import { SeoAutopilotSection } from "./admin/SeoAutopilot";
import { GrowthEngineSection } from "./admin/GrowthEngine";
import { FinanceSection } from "./admin/Finance";
import { SkeletonList } from "@/components/loading/skeletons";
import { BrandLoader } from "@/components/loading/BrandLoader";

const SECTIONS = [
  { key: "dashboard", label: "داشبورد", icon: LayoutDashboard },
  { key: "listings", label: "مدیریت آگهی‌ها", icon: ListChecks },
  { key: "trust", label: "اعتبارسنجی و ریسک", icon: ShieldCheck },
  { key: "finance", label: "مدیریت مالی و کیف پول", icon: CreditCard },
  { key: "users", label: "کاربران", icon: Users },
  { key: "agents", label: "مشاوران", icon: Briefcase },
  { key: "requests", label: "درخواست‌ها و پیام‌ها", icon: CalendarClock },
  { key: "support", label: "پشتیبانی آنلاین", icon: Headset },
  { key: "cms", label: "مدیریت محتوا", icon: Newspaper },
  { key: "regions", label: "مناطق جغرافیایی", icon: MapPin },
  { key: "seo-autopilot", label: "دستیار هوشمند سئو", icon: Activity },
  { key: "growth", label: "رشد هوشمند ویلاسنتو", icon: TrendingUp },
  { key: "comms", label: "ارتباطات و ربات‌ها", icon: MessageSquare },
  { key: "retargeting", label: "بازاریابی هوشمند و بازگشت مشتری", icon: Megaphone },
  { key: "lead-crawler", label: "خزنده سرنخ (دیوار/شیپور)", icon: Radar },
  // Smart Lead CRM lives on its dedicated page (/dashboard/marketing).
  { key: "lead-crm", label: "بازاریابی و جذب سرنخ", icon: UserPlus, href: "/dashboard/marketing" },
  { key: "settings", label: "تنظیمات سامانه", icon: Settings },
  { key: "audit", label: "لاگ فعالیت‌ها", icon: ScrollText },
];

const NAV_GROUPS = [
  { label: "نمای کلی", keys: ["dashboard"] },
  { label: "مدیریت سامانه", keys: ["listings", "users", "agents", "requests"] },
  { label: "عملیات و مالی", keys: ["finance", "trust", "regions"] },
  { label: "ارتباطات و بازاریابی", keys: ["support", "comms", "retargeting", "lead-crawler", "lead-crm"] },
  { label: "محتوا و هوشمندسازی", keys: ["cms", "seo-autopilot", "growth"] },
  { label: "تنظیمات و نظارت", keys: ["settings", "audit"] },
];

export function AdminView({ section }: { section?: string }) {
  const { me, loading } = useAuth();
  const active = section ?? "dashboard";
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false); // منوی موبایل
  // AGENT accounts are limited to the support workspace.
  const isFullAdmin = !!me && ["ADMIN", "SUPER_ADMIN"].includes(me.role);
  const visibleSections = isFullAdmin ? SECTIONS : SECTIONS.filter((item) => item.key === "support");
  const renderActive = isFullAdmin ? active : "support";
  const currentSection = visibleSections.find((item) => item.key === renderActive) ?? visibleSections[0];

  useSeo({ title: "داشبورد مدیریت | ویلاسنتو", noIndex: true });

  useEffect(() => {
    if (!loading && (!me || !["ADMIN", "SUPER_ADMIN", "AGENT"].includes(me.role))) navigate("/?auth=1");
  }, [loading, me]);

  if (!me || !["ADMIN", "SUPER_ADMIN", "AGENT"].includes(me.role)) {
    return <BrandLoader label="در حال بررسی دسترسی…" />;
  }

  return (
    <div className="vs-dashboard-shell vs-admin-shell mx-auto max-w-[90rem] px-4 py-6 sm:py-8">
      <header className="vs-dashboard-hero vs-admin-hero mb-6">
        <div className="vs-dashboard-hero-copy">
          <div className="vs-dashboard-eyebrow"><span className="vs-dashboard-eyebrow-dot" /> مرکز فرماندهی ویلاسنتو</div>
          <h1 className="vs-dashboard-hero-title">مدیریت یکپارچه ویلاسنتو</h1>
          <p className="vs-dashboard-hero-description">
            نمایی منظم از عملیات، محتوا و عملکرد سامانه؛ همه ابزارهای مدیریت در یک محیط متمرکز.
          </p>
          <div className="vs-dashboard-hero-meta">
            <span><ShieldCheck className="h-3.5 w-3.5" /> {me.role === "SUPER_ADMIN" ? "مدیر ارشد" : me.role === "AGENT" ? "کارشناس پشتیبانی" : "مدیر"}</span>
            <span><UserRound className="h-3.5 w-3.5" /> {me.fullName ?? faNum(me.phone)}</span>
          </div>
        </div>
        <div className="vs-dashboard-hero-actions">
          {isFullAdmin && <a href="/api/admin/export?entity=listings" className="vs-dashboard-hero-secondary">
            <Download className="h-4 w-4" /> خروجی Excel آگهی‌ها
          </a>}
          <span className="vs-admin-hero-mark" aria-hidden="true">VS</span>
        </div>
        <div className="vs-dashboard-hero-decoration" aria-hidden="true" />
      </header>

      <div className="vs-admin-layout flex flex-col lg:flex-row gap-5">
        <aside className={cn(
          "vs-admin-sidebar lg:sticky lg:top-20 lg:w-[17rem] lg:max-h-[calc(100vh-6rem)] lg:self-start shrink-0",
          sidebarCollapsed && "vs-admin-sidebar-collapsed"
        )}>
          <div className="vs-admin-nav-brand">
            <span className="vs-admin-nav-monogram">VS</span>
            <span><b>فضای مدیریت</b><small>کنترل و نظارت ویلاسنتو</small></span>
            <button
              type="button"
              className="vs-admin-nav-toggle"
              onClick={() => setSidebarCollapsed((value) => !value)}
              aria-label={sidebarCollapsed ? "باز کردن منوی مدیریت" : "جمع کردن منوی مدیریت"}
              aria-expanded={!sidebarCollapsed}
              title={sidebarCollapsed ? "باز کردن منو" : "جمع کردن منو"}
            >
              {sidebarCollapsed
                ? <PanelRightOpen className="h-4 w-4" />
                : <PanelRightClose className="h-4 w-4" />}
            </button>
          </div>

          <button
            type="button"
            className="mb-2 flex min-h-11 w-full items-center justify-between rounded-xl border bg-card px-4 text-sm font-bold lg:hidden"
            aria-expanded={menuOpen}
            aria-controls="admin-nav"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <span>{visibleSections.find((item) => item.key === renderActive)?.label ?? "بخش‌های مدیریت"}</span>
            <span className="text-xs text-muted-foreground">{menuOpen ? "بستن منو" : "تغییر بخش"}</span>
          </button>

          <nav id="admin-nav" data-open={menuOpen} className="vs-admin-nav flex gap-1.5 overflow-x-auto pb-2 lg:max-h-[calc(100vh-6rem)] lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden lg:rounded-2xl lg:p-2 lg:pb-2" aria-label="بخش‌های مدیریت">
            {NAV_GROUPS.map((group) => {
              const groupSections = visibleSections.filter((item) => group.keys.includes(item.key));
              if (!groupSections.length) return null;
              return (
                <div key={group.label} className="vs-admin-nav-group">
                  <span className="vs-admin-nav-group-title">{group.label}</span>
                  <div className="vs-admin-nav-group-items">
                    {groupSections.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => { setMenuOpen(false); navigate(("href" in item && item.href) ? item.href : `/admin/${item.key}`); }}
                        className={cn(
                          "vs-admin-nav-item flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-bold whitespace-nowrap transition-colors",
                          renderActive === item.key && "vs-admin-nav-item-active"
                        )}
                        aria-current={renderActive === item.key ? "page" : undefined}
                        aria-label={item.label}
                        title={sidebarCollapsed ? item.label : undefined}
                      >
                        <span className="vs-admin-nav-icon"><item.icon className="h-4 w-4" /></span>
                        <span className="vs-admin-nav-label">{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </nav>
        </aside>

        <div className="vs-admin-content flex-1 min-w-0">
          <header className="vs-admin-page-heading">
            <div className="min-w-0">
              <nav className="vs-admin-breadcrumb" aria-label="مسیر صفحه">
                <span>پنل مدیریت</span>
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span aria-current="page">{currentSection?.label ?? "داشبورد"}</span>
              </nav>
              <h2>{currentSection?.label ?? "داشبورد"}</h2>
              <p>مدیریت و پایش {currentSection?.label ?? "سامانه"} در فضای یکپارچه ویلاسنتو.</p>
            </div>
            <span className="vs-admin-page-context">VILASENTO ADMIN</span>
          </header>

          {renderActive === "dashboard" && <Dashboard />}
          {renderActive === "listings" && <ListingsSection />}
          {renderActive === "trust" && <TrustSection />}
          {renderActive === "finance" && <FinanceSection />}
          {renderActive === "users" && <UsersSection />}
          {renderActive === "agents" && <AgentsSection />}
          {renderActive === "requests" && <RequestsSection />}
          {renderActive === "cms" && <CmsSection />}
          {renderActive === "regions" && <RegionsSection />}
          {renderActive === "seo-autopilot" && <SeoAutopilotSection />}
          {renderActive === "growth" && <GrowthEngineSection />}
          {renderActive === "comms" && <CommsSection />}
          {renderActive === "retargeting" && <RetargetingSection />}
          {renderActive === "lead-crawler" && <LeadCrawlerSection />}
          {renderActive === "settings" && <SettingsSection />}
          {renderActive === "audit" && <AuditSection />}
          {renderActive === "support" && <SupportSection />}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────── Dashboard (real stats) ───────────────────────────
type Overview = {
  kpis: {
    propsTotal: number; propsPublished: number; propsPending: number; propsRejected: number;
    propsExpired: number; propsDraft: number;
    usersTotal: number; agentsTotal: number; ownersTotal: number;
    visitsTotal: number; visitsNew: number; messagesNew: number; reportsOpen: number;
    viewsTotal: number; viewsMonth: number; listingsMonth: number; usersMonth: number;
    contactClicksTotal: number; contactClicksMonth: number; pendingVerifications: number;
  };
};

const CHART_COLORS = ["var(--primary)", "var(--gold-bg)", "var(--chart-2)", "var(--destructive)", "var(--muted-foreground)"];

/** برچسب فارسی امن برای Actionهای لاگ؛ Action ناشناخته حذف نمی‌شود و خام نمایش داده می‌شود. */
const AUDIT_ACTION_LABELS: Record<string, string> = {
  LISTING_CREATE: "ثبت آگهی",
  LISTING_UPDATE: "ویرایش آگهی",
  LISTING_DELETE: "حذف آگهی",
  LISTING_ADMIN_DELETE: "حذف مدیریتی آگهی",
  LISTING_STATUS_CHANGE: "تغییر وضعیت آگهی",
  LISTING_SUBMIT: "ارسال آگهی برای بررسی",
  LISTING_EXTEND: "تمدید آگهی",
  LISTING_FEATURED_TOGGLE: "تغییر وضعیت ویژه آگهی",
  LISTING_VERIFY: "اعتبارسنجی آگهی",
  LISTING_REPORT: "گزارش آگهی",
  AGENT_UPSERT: "ثبت/ویرایش مشاور",
  AGENT_TOGGLE_ACTIVE: "فعال/غیرفعال‌سازی مشاور",
  USER_ROLE_CHANGE: "تغییر نقش کاربر",
  USER_BLOCK_TOGGLE: "مسدودسازی/رفع مسدودی کاربر",
  USER_PASSWORD_RESET: "بازنشانی رمز عبور کاربر",
  USER_SET_PASSWORD: "تولید رمز موقت کاربر",
  BOOKING_CREATE: "ثبت رزرو",
  BOOKING_STATUS_CHANGE: "تغییر وضعیت رزرو",
  BOOKING_CANCEL: "لغو رزرو",
  WALLET_ADJUST: "اصلاح موجودی کیف پول",
  WALLET_REFUND: "بازپرداخت به کیف پول",
  WALLET_STATUS_CHANGE: "تغییر وضعیت کیف پول",
  PAYMENT_VERIFY: "تأیید پرداخت",
  SETTINGS_UPDATE: "به‌روزرسانی تنظیمات سامانه",
  ARTICLE_CREATE: "ثبت مقاله",
  ARTICLE_UPDATE: "ویرایش مقاله",
  ARTICLE_DELETE: "حذف مقاله",
  CMS_PAGE_UPDATE: "به‌روزرسانی صفحه ثابت",
  BANNER_UPDATE: "به‌روزرسانی بنر",
  FAQ_UPDATE: "به‌روزرسانی پرسش متداول",
  REGION_UPDATE: "به‌روزرسانی منطقه",
  CAMPAIGN_CREATE: "ایجاد کمپین",
  CAMPAIGN_APPROVE: "تأیید ارسال کمپین",
  CAMPAIGN_CANCEL: "لغو کمپین",
  VISIT_DONE: "ثبت بازدید انجام‌شده",
};

function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action;
}

/** کارت خطای مستقل هر بخش داشبورد — هیچ عدد جعلی جایگزین داده ناموفق نمی‌شود. */
function DashboardSectionError({ title, message, onRetry, retrying }: { title: string; message: string; onRetry: () => void; retrying?: boolean }) {
  return (
    <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4" role="alert">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">دریافت «{title}» ناموفق بود</p>
          <p className="mt-1 text-xs leading-6 text-muted-foreground">{message}</p>
        </div>
        <Button size="sm" variant="outline" onClick={onRetry} disabled={retrying}>
          <RefreshCcw className={cn("h-3.5 w-3.5", retrying && "animate-spin")} /> تلاش مجدد
        </Button>
      </div>
    </div>
  );
}

function Dashboard() {
  const overview = useQuery({
    queryKey: ["admin-overview"],
    queryFn: () => api.get<Overview>("/api/admin/overview"),
  });
  const charts = useQuery({
    queryKey: ["admin-charts"],
    queryFn: () => api.get<{
      series: { date: string; views: number; contactClicks: number; listings: number; users: number }[];
      byType: { label: string; count: number }[];
      byTransactionType: { label: string; count: number }[];
      byStatus: { label: string; count: number }[];
      topViewed: { id: string; title: string; viewCount: number }[];
    }>("/api/admin/charts?days=30"),
  });
  const recents = useQuery({
    queryKey: ["admin-recents"],
    queryFn: () => api.get<{
      latestListings: { id: string; title: string; code: string; status: string; city: { name: string }; host: { fullName: string | null; phone: string }; createdAt: string; images: { url: string }[] }[];
      latestVisits: { id: string; code: string; name: string; status: string; property: { title: string }; createdAt: string }[];
      latestMessages: { id: string; name: string; body: string; status: string; createdAt: string }[];
      latestAudit: { id: string; action: string; actorPhone: string | null; actor: { fullName: string | null } | null; createdAt: string }[];
      latestUsers: { id: string; fullName: string | null; phone: string; role: string; createdAt: string }[];
    }>("/api/admin/recents"),
  });

  const k = overview.data?.kpis;
  const overviewError = overview.isError && overview.error instanceof Error ? overview.error.message : "خطای نامشخص در دریافت آمار";

  return (
    <div className="vs-admin-overview space-y-6">
      {/* KPI cards — چهار وضعیت مستقل: Loading / Success / Empty / Error */}
      {overview.isLoading ? (
        <SkeletonList count={8} className="grid grid-cols-2 md:grid-cols-4 gap-3" itemClassName="h-24 rounded-2xl" />
      ) : overview.isError ? (
        <DashboardSectionError title="آمار کلی داشبورد" message={overviewError} onRetry={() => overview.refetch()} retrying={overview.isRefetching} />
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {/* داده‌های این بخش فقط از پاسخ موفق API می‌آیند؛ هیچ صفر جعلی در حالت خطا نمایش داده نمی‌شود */}
          <StatCard title="کل املاک" value={k?.propsTotal ?? 0} icon={<ListChecks className="h-5 w-5" />} tone="primary" />
          <StatCard title="منتشرشده" value={k?.propsPublished ?? 0} icon={<Eye className="h-5 w-5" />} />
          <StatCard title="در انتظار تأیید" value={k?.propsPending ?? 0} icon={<PlusCircle className="h-5 w-5" />} tone="warning" hint="نیازمند بررسی" />
          <StatCard title="ردشده" value={k?.propsRejected ?? 0} icon={<ListChecks className="h-5 w-5" />} tone="danger" />
          <StatCard title="منقضی‌شده" value={k?.propsExpired ?? 0} icon={<ListChecks className="h-5 w-5" />} />
          <StatCard title="کاربران" value={k?.usersTotal ?? 0} icon={<Users className="h-5 w-5" />} hint={`${faNum(k?.usersMonth ?? 0)} کاربر جدید این ماه`} />
          <StatCard title="مشاوران" value={k?.agentsTotal ?? 0} icon={<Briefcase className="h-5 w-5" />} hint={`${faNum(k?.ownersTotal ?? 0)} مالک`} />
          <StatCard title="درخواست بازدید" value={k?.visitsTotal ?? 0} icon={<CalendarClock className="h-5 w-5" />} tone="warning" hint={`${faNum(k?.visitsNew ?? 0)} جدید`} />
          <StatCard title="پیام‌های جدید" value={k?.messagesNew ?? 0} icon={<MessagesSquare className="h-5 w-5" />} tone="warning" />
          <StatCard title="گزارش آگهی باز" value={k?.reportsOpen ?? 0} icon={<ScrollText className="h-5 w-5" />} tone="danger" />
          <StatCard title="مجموع بازدید آگهی‌ها" value={k?.viewsTotal ?? 0} icon={<Eye className="h-5 w-5" />} hint={`${faNum(k?.viewsMonth ?? 0)} این ماه`} />
          <StatCard title="آگهی‌های این ماه" value={k?.listingsMonth ?? 0} icon={<PlusCircle className="h-5 w-5" />} />
          <StatCard title="کلیک تماس (کل)" value={k?.contactClicksTotal ?? 0} icon={<Phone className="h-5 w-5" />} hint={`${faNum(k?.contactClicksMonth ?? 0)} این ماه`} />
          <StatCard title="در انتظار اعتبارسنجی" value={k?.pendingVerifications ?? 0} icon={<ShieldCheck className="h-5 w-5" />} tone="warning" hint="بخش اعتبارسنجی و ریسک" />
        </div>
      )}

      {/* charts — وضعیت خطا و خالی مستقل از KPIها */}
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-2xl border bg-card p-4">
          <h3 className="font-black text-sm mb-3">بازدید املاک، کلیک تماس، ثبت آگهی و کاربران جدید (۳۰ روز)</h3>
          {charts.isLoading ? <SkeletonList className="" itemClassName="h-64 rounded-xl" /> : charts.isError ? (
            <DashboardSectionError
              title="نمودار ۳۰ روز"
              message={charts.error instanceof Error ? charts.error.message : "خطای نامشخص"}
              onRetry={() => charts.refetch()}
              retrying={charts.isRefetching}
            />
          ) : !(charts.data?.series?.length) ? (
            <div className="grid h-64 place-items-center text-xs text-muted-foreground">هنوز داده‌ای برای نمودار ثبت نشده است.</div>
          ) : (
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={charts.data?.series ?? []}>
                  <defs>
                    <linearGradient id="gv" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="gl" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--gold-bg)" stopOpacity={0.3} />
                      <stop offset="100%" stopColor="var(--gold-bg)" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="date" tick={{ fontSize: 9 }} tickFormatter={(v: string) => v.slice(5)} />
                  <YAxis tick={{ fontSize: 10 }} width={32} />
                  <Tooltip contentStyle={{ direction: "rtl", fontSize: 12, borderRadius: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 11, direction: "rtl" }} />
                  <Area type="monotone" dataKey="views" name="بازدید" stroke="var(--primary)" fill="url(#gv)" strokeWidth={2} />
                  <Area type="monotone" dataKey="listings" name="آگهی جدید" stroke="var(--gold-bg)" fill="url(#gl)" strokeWidth={2} />
                  <Area type="monotone" dataKey="users" name="کاربر جدید" stroke="var(--chart-2)" fillOpacity={0.06} fill="var(--chart-2)" strokeWidth={2} />
                  <Area type="monotone" dataKey="contactClicks" name="کلیک تماس" stroke="var(--destructive)" fillOpacity={0.05} fill="var(--destructive)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-2xl border bg-card p-4">
          <h3 className="font-black text-sm mb-3">توزیع وضعیت آگهی‌ها</h3>
          {charts.isLoading ? <SkeletonList className="" itemClassName="h-64 rounded-xl" /> : charts.isError ? (
            <DashboardSectionError
              title="توزیع وضعیت آگهی‌ها"
              message={charts.error instanceof Error ? charts.error.message : "خطای نامشخص"}
              onRetry={() => charts.refetch()}
              retrying={charts.isRefetching}
            />
          ) : !(charts.data?.byStatus?.length) ? (
            <div className="grid h-64 place-items-center text-xs text-muted-foreground">هنوز آگهی‌ای برای توزیع وضعیت ثبت نشده است.</div>
          ) : (
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={charts.data?.byStatus ?? []} dataKey="count" nameKey="label" innerRadius={45} outerRadius={80} paddingAngle={2}>
                    {(charts.data?.byStatus ?? []).map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                  </Pie>
                  <Tooltip contentStyle={{ direction: "rtl", fontSize: 12, borderRadius: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 10, direction: "rtl" }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        {/* recent listings */}
        <div className="lg:col-span-2 rounded-2xl border bg-card p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-black text-sm">آخرین آگهی‌های ثبت‌شده</h3>
            <button className="text-xs text-primary hover:underline" onClick={() => navigate("/admin/listings")}>مدیریت آگهی‌ها</button>
          </div>
          {recents.isError ? (
            <DashboardSectionError
              title="آخرین آگهی‌ها"
              message={recents.error instanceof Error ? recents.error.message : "خطای نامشخص"}
              onRetry={() => recents.refetch()}
              retrying={recents.isRefetching}
            />
          ) : (recents.data?.latestListings?.length ?? 0) === 0 && recents.isSuccess ? (
            <p className="py-6 text-center text-xs text-muted-foreground">هنوز آگهی‌ای ثبت نشده است.</p>
          ) : (
            <div className="space-y-2.5">
              {(recents.data?.latestListings ?? []).map((l) => (
                <div key={l.id} className="flex items-center gap-3">
                  <span className="w-12 h-10 rounded-lg bg-muted overflow-hidden shrink-0">
                    {l.images[0] && <img src={l.images[0].url} alt={l.title} className="h-full w-full object-cover" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link to={`/property/${l.id}`} className="text-xs font-bold line-clamp-1 hover:text-primary">{l.title}</Link>
                    <div className="text-[10px] text-muted-foreground mt-0.5">{l.city.name} · {l.host.fullName ?? l.host.phone} · {faDateTime(l.createdAt)}</div>
                  </div>
                  <span className="text-[10px] rounded-full bg-muted px-2 py-1 shrink-0">{l.status === "PENDING" ? "در انتظار" : l.status === "PUBLISHED" ? "منتشرشده" : l.status}</span>
                </div>
              ))}
              {recents.isLoading && <SkeletonList className="" itemClassName="h-32 rounded-xl" />}
            </div>
          )}
        </div>

        {/* new requests */}
        <div className="rounded-2xl border bg-card p-4">
          <h3 className="font-black text-sm mb-3">درخواست‌ها و پیام‌های جدید</h3>
          {recents.isError ? (
            <DashboardSectionError
              title="درخواست‌ها و پیام‌های جدید"
              message={recents.error instanceof Error ? recents.error.message : "خطای نامشخص"}
              onRetry={() => recents.refetch()}
              retrying={recents.isRefetching}
            />
          ) : (recents.data?.latestVisits?.length ?? 0) === 0 && (recents.data?.latestMessages?.length ?? 0) === 0 && recents.isSuccess ? (
            <p className="py-6 text-center text-xs text-muted-foreground">درخواست یا پیام جدیدی وجود ندارد.</p>
          ) : (
            <div className="space-y-2.5">
              {(recents.data?.latestVisits ?? []).slice(0, 3).map((v) => (
                <div key={v.id} className="text-xs">
                  <div className="font-bold flex items-center gap-1.5">
                    <CalendarClock className="h-3.5 w-3.5 text-primary" /> بازدید {v.code}
                  </div>
                  <div className="text-muted-foreground line-clamp-1 mt-0.5">{v.name} — {v.property.title}</div>
                </div>
              ))}
              {(recents.data?.latestMessages ?? []).slice(0, 3).map((m) => (
                <div key={m.id} className="text-xs">
                  <div className="font-bold flex items-center gap-1.5">
                    <MessagesSquare className="h-3.5 w-3.5 text-primary" /> پیام {m.name}
                  </div>
                  <div className="text-muted-foreground line-clamp-1 mt-0.5">{m.body}</div>
                </div>
              ))}
              {recents.isLoading && <SkeletonList className="" itemClassName="h-28 rounded-xl" />}
            </div>
          )}
        </div>
      </div>

      {/* recent audit */}
      <div className="rounded-2xl border bg-card p-4">
        <h3 className="font-black text-sm mb-3">آخرین فعالیت‌های کاربران</h3>
        {recents.isError ? (
          <DashboardSectionError
            title="فعالیت‌های اخیر"
            message={recents.error instanceof Error ? recents.error.message : "خطای نامشخص"}
            onRetry={() => recents.refetch()}
            retrying={recents.isRefetching}
          />
        ) : (recents.data?.latestAudit?.length ?? 0) === 0 && recents.isSuccess ? (
          <p className="py-6 text-center text-xs text-muted-foreground">فعالیتی ثبت نشده است.</p>
        ) : (
          <div className="grid md:grid-cols-2 gap-2">
            {(recents.data?.latestAudit ?? []).map((a) => (
              <div key={a.id} className="flex items-center justify-between text-xs rounded-lg bg-muted/50 px-3 py-2">
                <span className="font-bold">{auditActionLabel(a.action)}</span>
                <span className="text-muted-foreground">{a.actor?.fullName ?? a.actorPhone ?? "سیستم"} · {faDateTime(a.createdAt)}</span>
              </div>
            ))}
            {recents.isLoading && <SkeletonList className="md:col-span-2" itemClassName="h-24 rounded-xl" />}
          </div>
        )}
      </div>
    </div>
  );
}
