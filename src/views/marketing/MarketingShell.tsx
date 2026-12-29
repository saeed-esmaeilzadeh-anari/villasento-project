"use client";

/**
 * بخش «بازاریابی و جذب سرنخ» — داشبورد اختصاصی /dashboard/marketing
 *
 * ۱۰ زیربخش: نمای کلی، سرنخ‌ها، منابع جذب، کمپین‌ها، قالب پیام،
 * ارائه‌دهندگان پیام‌رسانی، مدیریت رضایت، گزارش ارسال، تنظیمات اتوماسیون،
 * لاگ فعالیت‌ها.
 *
 * قراردادهای ثابت UI:
 *  - شماره تلفن‌ها همیشه ماسک‌شده نمایش داده می‌شوند.
 *  - هیچ آمار جعلی نمایش داده نمی‌شود؛ همه ارقام از دیتابیس می‌آیند.
 *  - عملیات حساس (تأیید ارسال واقعی) با تأییدیه صریح مدیر ارشد انجام می‌شود.
 */

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/store";
import { useSeo } from "@/lib/seo";
import { navigate } from "@/lib/router";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Users, LayoutDashboard, Send, MessageSquareText, Webhook, ShieldCheck,
  Activity, ScrollText, DatabaseZap, BarChart3, ArrowRight,
} from "lucide-react";
import { OverviewSection } from "./sections/Overview";
import { LeadsSection } from "./sections/Leads";
import { SourcesSection } from "./sections/Sources";
import { CampaignsSection } from "./sections/Campaigns";
import { TemplatesSection } from "./sections/Templates";
import { ProvidersSection } from "./sections/Providers";
import { ConsentSection } from "./sections/Consent";
import { DeliverySection } from "./sections/Delivery";
import { AutomationSection } from "./sections/Automation";
import { AuditLogsSection } from "./sections/AuditLogs";

const SECTIONS = [
  { key: "overview", label: "نمای کلی", icon: LayoutDashboard, desc: "شاخص‌های جذب سرنخ و ارسال" },
  { key: "leads", label: "سرنخ‌ها", icon: Users, desc: "مدیریت کامل CRM سرنخ‌ها" },
  { key: "sources", label: "منابع جذب", icon: DatabaseZap, desc: "کانال‌های ورودی و پایش فرصت‌ها" },
  { key: "campaigns", label: "کمپین‌ها", icon: Send, desc: "ایجاد، تأیید و زمان‌بندی" },
  { key: "templates", label: "قالب پیام", icon: MessageSquareText, desc: "متن‌های بازاریابی و پلیس‌هولدرها" },
  { key: "providers", label: "ارائه‌دهندگان", icon: Webhook, desc: "وضعیت SMS و پیام‌رسان‌ها" },
  { key: "consent", label: "مدیریت رضایت", icon: ShieldCheck, desc: "دفتر رضایت و لیست انسداد" },
  { key: "delivery", label: "گزارش ارسال", icon: BarChart3, desc: "وضعیت صف و تحویل واقعی" },
  { key: "automation", label: "تنظیمات اتوماسیون", icon: Activity, desc: "سهمیه، ساعات سکوت، کلید ارسال" },
  { key: "audit", label: "لاگ فعالیت‌ها", icon: ScrollText, desc: "ردپای کامل عملیات" },
] as const;

type SectionKey = (typeof SECTIONS)[number]["key"];

export function MarketingDashboard({ initialSection }: { initialSection?: string }) {
  const { me, loading, fetchMe } = useAuth();
  const [active, setActive] = useState<SectionKey>(
    (SECTIONS.some((s) => s.key === initialSection) ? initialSection : "overview") as SectionKey
  );

  useSeo({ title: "بازاریابی و جذب سرنخ | ویلاسنتو", noIndex: true });

  // This is a dedicated App Router page, outside the SPA shell that normally hydrates auth.
  useEffect(() => {
    void fetchMe();
  }, [fetchMe]);

  const isFullAdmin = !!me && ["ADMIN", "SUPER_ADMIN"].includes(me.role);
  const isSuper = me?.role === "SUPER_ADMIN";

  useEffect(() => {
    if (!loading && (!me || !isFullAdmin)) {
      navigate("/?auth=1", { replace: true });
    }
  }, [loading, me, isFullAdmin]);

  if (loading) {
    return <div className="mx-auto max-w-lg px-4 py-24"><Skeleton className="h-40 rounded-2xl" /></div>;
  }
  if (!me || !isFullAdmin) return null;

  return (
    <div className="vs-dashboard-shell vs-admin-shell mx-auto max-w-[90rem] px-4 py-6 sm:py-8">
      <header className="vs-dashboard-hero vs-admin-hero mb-6">
        <div className="vs-dashboard-hero-copy">
          <div className="vs-dashboard-eyebrow"><span className="vs-dashboard-eyebrow-dot" /> بازاریابی مبتنی بر رضایت</div>
          <h1 className="vs-dashboard-hero-title">جذب هوشمند مالکان ویلا</h1>
          <p className="vs-dashboard-hero-description">
            CRM سرنخ‌ها، کمپین‌های رضایت‌محور و اتوماسیون بازاریابی — هیچ پیامی بدون رضایت مستند مالک ارسال نمی‌شود.
          </p>
          <div className="vs-dashboard-hero-meta">
            <span>{isSuper ? "مدیر ارشد — دسترسی کامل" : "مدیر — بدون تأیید ارسال واقعی"}</span>
          </div>
        </div>
        <div className="vs-dashboard-hero-actions">
          <button onClick={() => navigate("/admin")} className="vs-dashboard-hero-secondary inline-flex items-center gap-1.5">
            <ArrowRight className="h-4 w-4" /> بازگشت به پنل مدیریت
          </button>
        </div>
        <div className="vs-dashboard-hero-decoration" aria-hidden="true" />
      </header>

      <div className="vs-admin-layout flex flex-col lg:flex-row gap-5">
        <aside className="vs-admin-sidebar lg:sticky lg:top-20 lg:w-[17rem] lg:max-h-[calc(100vh-6rem)] lg:self-start shrink-0">
          <div className="vs-admin-nav-brand">
            <span className="vs-admin-nav-monogram">VS</span>
            <span><b>بازاریابی و سرنخ</b><small>مبتنی بر رضایت و امنیت</small></span>
          </div>
          <nav className="vs-admin-nav flex gap-1.5 overflow-x-auto pb-2 lg:max-h-[calc(100vh-6rem)] lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden lg:rounded-2xl lg:p-2" aria-label="بخش‌های بازاریابی">
            {SECTIONS.map((s) => (
              <button
                key={s.key}
                onClick={() => setActive(s.key)}
                className={cn(
                  "vs-admin-nav-item flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-bold whitespace-nowrap transition-colors",
                  active === s.key && "vs-admin-nav-item-active"
                )}
                aria-current={active === s.key ? "page" : undefined}
              >
                <span className="vs-admin-nav-icon"><s.icon className="h-4 w-4" /></span>
                <span className="flex flex-col items-start leading-tight">
                  <span>{s.label}</span>
                  <span className="text-[10px] font-medium text-muted-foreground hidden lg:block">{s.desc}</span>
                </span>
              </button>
            ))}
          </nav>
        </aside>

        <div className="vs-admin-content flex-1 min-w-0">
          {active === "overview" && <OverviewSection isSuper={isSuper} />}
          {active === "leads" && <LeadsSection />}
          {active === "sources" && <SourcesSection />}
          {active === "campaigns" && <CampaignsSection isSuper={isSuper} />}
          {active === "templates" && <TemplatesSection />}
          {active === "providers" && <ProvidersSection />}
          {active === "consent" && <ConsentSection />}
          {active === "delivery" && <DeliverySection />}
          {active === "automation" && <AutomationSection isSuper={isSuper} />}
          {active === "audit" && <AuditLogsSection />}
        </div>
      </div>
    </div>
  );
}
