"use client";

import { api, type Me } from "@/lib/api";
import { useAuth, useCompare } from "@/lib/store";
import { ThemeSettingsPanel } from "@/components/theme/ThemeSettingsPanel";
import { Palette as PaletteIcon } from "lucide-react";
import { Link, navigate, useRoute } from "@/lib/router";
import { usePathname } from "next/navigation";
import { resolveNotificationRoute } from "@/lib/notificationLinks";
import { faNum, ROLE_LABELS, BRAND } from "@/lib/fa";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import Image from 'next/image';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Heart, LogOut, Menu, Bell, Home, Search, Building2, ShieldCheck,
  LayoutDashboard, UserRound, KeyRound, Phone, X, UserPlus, GitCompareArrows,
  Newspaper, PlusCircle, Scale, CheckCheck, CalendarDays,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useEffect, useState } from "react";
import { AuthDialog } from "./AuthDialog";

export type MenuItem = { label: string; to: string; icon?: typeof Home };

type HeaderNotification = {
  id: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
  link?: string | null;
};

type NotificationResponse = {
  items: HeaderNotification[];
  unread: number;
};

function openNotificationDestination(link: string | null | undefined) {
  const destination = resolveNotificationRoute(link);
  if (!destination) return;
  if (destination.kind === "page") {
    window.location.assign(destination.href);
    return;
  }
  navigate(destination.href);
}

export const DEFAULT_MENU: MenuItem[] = [
  { label: "خرید ویلا", to: "/l/buy-villa", icon: Home },
  { label: "اجاره روزانه ویلا", to: "/stay", icon: CalendarDays },
  { label: "رهن و اجاره ماهانه", to: "/l/rent-villa", icon: KeyRound },
  { label: "باغ‌ویلا", to: "/search?types=GARDEN_VILLA", icon: Building2 },
  { label: "جستجوی املاک", to: "/search", icon: Search },
  { label: "مقالات", to: "/articles", icon: Newspaper },
];

/** مسیرهای تمیز سرور که نباید به hash-SPA بروند */
const CLEAN_ROUTE_TOS = ["/stay", "/l"];

function NavLink({ item, className, onClick, active = false }: { item: MenuItem; className?: string; onClick?: () => void; active?: boolean }) {
  const Icon = item.icon;
  const content = (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
      {item.label}
    </span>
  );
  if (CLEAN_ROUTE_TOS.some((t) => item.to === t || item.to.startsWith(t + "/") || item.to.startsWith(t + "?"))) {
    return (
      <a href={item.to} className={className} onClick={onClick} aria-current={active ? "page" : undefined}>
        {content}
      </a>
    );
  }
  return (
    <Link to={item.to} className={className} onClick={onClick} aria-current={active ? "page" : undefined}>
      {content}
    </Link>
  );
}

export function Header({ static: isStatic = false }: { static?: boolean } = {}) {
  const { me, loading, openAuth, logout } = useAuth();
  const compareCount = useCompare((s) => s.ids.length);
  const queryClient = useQueryClient();
  const notificationQueryKey = ["notifications", me?.id] as const;
  const [themeOpen, setThemeOpen] = useState(false);
  const { data: site } = useQuery({
    queryKey: ["home"],
    queryFn: () => api.get<{ site?: { supportPhone: string } }>('/api/home'),
    staleTime: 5 * 60 * 1000,
    select: (d) => d.site,
  });
  const { data: notif, isLoading: notificationsLoading } = useQuery<NotificationResponse>({
    queryKey: notificationQueryKey,
    queryFn: () => api.get<NotificationResponse>("/api/notifications"),
    enabled: !!me,
    refetchInterval: 30000,
  });

  const [mobileOpen, setMobileOpen] = useState(false);
  const links = DEFAULT_MENU;
  const route = useRoute();
  const pathname = usePathname() ?? "/";
  const currentPath = pathname === "/" ? route.path : pathname;
  const isMenuItemActive = (item: MenuItem) => {
    const [targetPath, query = ""] = item.to.split("?");
    const pathMatches =
      currentPath === targetPath ||
      (["/articles", "/stay"].includes(targetPath) && currentPath.startsWith(targetPath + "/"));
    if (!pathMatches) return false;
    return [...new URLSearchParams(query).entries()].every(([key, value]) => route.params.getAll(key).includes(value));
  };

  const canPanel = me && me.role !== "CUSTOMER";
  const isAdmin = me && (me.role === "ADMIN" || me.role === "SUPER_ADMIN");

  const markNotificationRead = async (notification: HeaderNotification) => {
    if (!notification.readAt) {
      queryClient.setQueryData<NotificationResponse>(notificationQueryKey, (current) => {
        if (!current) return current;
        const wasUnread = current.items.some((item) => item.id === notification.id && !item.readAt);
        return {
          ...current,
          unread: Math.max(0, current.unread - (wasUnread ? 1 : 0)),
          items: current.items.map((item) =>
            item.id === notification.id ? { ...item, readAt: new Date().toISOString() } : item
          ),
        };
      });

      try {
        await api.post("/api/notifications", { ids: [notification.id] });
      } catch {
        toast.error("وضعیت خوانده‌شدن اعلان ذخیره نشد");
        void queryClient.invalidateQueries({ queryKey: notificationQueryKey });
      }
    }

    if (notification.link) {
      if (!resolveNotificationRoute(notification.link)) {
        toast.error("پیوند این اعلان معتبر نیست");
        return;
      }
      openNotificationDestination(notification.link);
    }
  };

  const markAllNotificationsRead = async () => {
    if (!notif?.unread) return;
    const readAt = new Date().toISOString();
    queryClient.setQueryData<NotificationResponse>(notificationQueryKey, (current) =>
      current
        ? { ...current, unread: 0, items: current.items.map((item) => ({ ...item, readAt: item.readAt ?? readAt })) }
        : current
    );
    try {
      await api.post("/api/notifications", {});
    } catch {
      toast.error("خوانده‌شدن همه اعلان‌ها ذخیره نشد");
      void queryClient.invalidateQueries({ queryKey: notificationQueryKey });
    }
  };

  return (
    <>
      <header className={isStatic ? "vs-site-header border-b" : "vs-site-header sticky top-0 z-40 glass border-b"}>
        <div className="mx-auto max-w-7xl px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {/* Mobile menu */}
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="lg:hidden" aria-label="منو">
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="w-[min(88vw,20rem)] max-w-[88vw] p-4">
                <div className="font-black text-lg mb-4 text-primary">{BRAND}</div>
                <nav aria-label="ناوبری اصلی موبایل" className="flex flex-col gap-1">
                  {links.map((l) => {
                    const active = isMenuItemActive(l);
                    return (
                      <NavLink key={l.to} item={l} active={active} className={cn("flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-muted", active && "bg-primary/5 font-bold text-primary")} onClick={() => setMobileOpen(false)} />
                    );
                  })}
                  <Link to="/new-listing" className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold text-primary hover:bg-primary/5" onClick={() => setMobileOpen(false)}>
                    <PlusCircle className="h-4 w-4" /> ثبت آگهی رایگان
                  </Link>
                  {me && (
                    <>
                      {canPanel && (
                        <Link to="/account" className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-muted" onClick={() => setMobileOpen(false)}>
                          <LayoutDashboard className="h-4 w-4" /> پنل کاربری
                        </Link>
                      )}
                      {isAdmin && (
                        <Link to="/admin" className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-muted" onClick={() => setMobileOpen(false)}>
                          <ShieldCheck className="h-4 w-4" /> پنل مدیریت
                        </Link>
                      )}
                      <Link to="/account" className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-muted" onClick={() => setMobileOpen(false)}>
                        <UserRound className="h-4 w-4" /> حساب من
                      </Link>
                      <Link to="/favorites" className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-muted" onClick={() => setMobileOpen(false)}>
                        <Heart className="h-4 w-4" /> علاقه‌مندی‌ها
                      </Link>
                      <Link to="/compare" className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-muted" onClick={() => setMobileOpen(false)}>
                        <GitCompareArrows className="h-4 w-4" /> مقایسه املاک {compareCount > 0 && `(${faNum(compareCount)})`}
                      </Link>
                    </>
                  )}
                  <button
                    type="button"
                    className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-muted w-full text-right"
                    onClick={() => { setMobileOpen(false); setThemeOpen(true); }}
                  >
                    <PaletteIcon className="h-4 w-4" /> تنظیمات ظاهری
                  </button>
                  {!me && (
                    <Button className="mt-2" onClick={() => { setMobileOpen(false); openAuth(); }}>
                      ورود | ثبت‌نام
                    </Button>
                  )}
                </nav>
              </SheetContent>
            </Sheet>

            <Link to="/" className="flex items-center gap-2" aria-label="ویلاسنتو — صفحه اصلی">
              {/* <span className="w-9 h-9 rounded-xl bg-primary text-primary-foreground grid place-items-center font-black text-base leading-none">VS</span> */}
                <Image
                      src="/icon.svg"
                      alt="لوگوی ویلاسنتو"
                      width={36}
                      height={36}
                      priority
                      className="w-9 h-9 shrink-0 object-contain"
                    />    
              <span className="text-xl font-black text-primary hidden sm:block">{BRAND}</span>
            </Link>

            <nav aria-label="ناوبری اصلی" className="hidden lg:flex items-center gap-1 mr-4">
              {links.map((l) => {
                const active = isMenuItemActive(l);
                return (
                  <NavLink key={l.to} item={l} active={active} className={cn("px-2.5 py-2 rounded-lg text-sm font-medium text-foreground/80 hover:bg-muted hover:text-foreground transition-colors", active && "bg-primary/5 font-bold text-primary")} />
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-1.5">
            {/* official contact (click-to-call) */}
            <a
              href={`tel:${(site?.supportPhone ?? "09356966365").replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c)))}`}
              className="hidden xl:flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-bold text-primary hover:bg-primary/5 transition-colors"
              aria-label="تماس با ویلاسنتو"
            >
              <Phone className="h-4 w-4" />
              <span dir="ltr">{faNum(site?.supportPhone ?? "09356966365")}</span>
            </a>

            <Button asChild variant="outline" size="sm" className="hidden md:inline-flex font-bold border-primary/30 text-primary hover:bg-primary/5">
              <Link to="/new-listing">
                <PlusCircle className="h-4 w-4" />
                ثبت آگهی رایگان
              </Link>
            </Button>

            <Button variant="ghost" size="icon" aria-label="تنظیمات ظاهری" onClick={() => setThemeOpen(true)}>
              <PaletteIcon className="h-5 w-5" />
            </Button>

            {loading ? (
              <div className="w-24 h-9 rounded-lg bg-muted animate-pulse" />
            ) : me ? (
              <>
                <Button asChild variant="ghost" size="icon" className="relative hidden sm:inline-flex" aria-label="مقایسه املاک">
                  <Link to="/compare">
                    <GitCompareArrows className="h-5 w-5" />
                    {compareCount > 0 && (
                      <span className="absolute -top-0.5 -left-0.5 h-4 min-w-4 rounded-full bg-primary text-primary-foreground text-[10px] grid place-items-center px-1">
                        {faNum(compareCount)}
                      </span>
                    )}
                  </Link>
                </Button>
                {/* notifications */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" className="relative" aria-label="اعلان‌ها">
                      <Bell className="h-5 w-5" />
                      {!!notif?.unread && (
                        <span className="absolute -top-0.5 -left-0.5 h-4 min-w-4 rounded-full bg-red-500 text-white text-[10px] grid place-items-center px-1">
                          {faNum(notif.unread)}
                        </span>
                      )}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-80 max-h-96 overflow-y-auto scrollbar-thin">
                    <DropdownMenuLabel>اعلان‌ها</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {!!notif?.unread && (
                      <>
                        <DropdownMenuItem
                          className="flex items-center gap-2 py-2 text-xs font-semibold text-primary"
                          onSelect={() => { void markAllNotificationsRead(); }}
                        >
                          <CheckCheck className="h-4 w-4" />
                          همه اعلان‌ها خوانده‌شده علامت‌گذاری شوند
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                      </>
                    )}
                    {notificationsLoading ? (
                      <div className="text-center text-sm text-muted-foreground py-6">در حال دریافت اعلان‌ها…</div>
                    ) : notif?.items?.length ? (
                      notif.items.map((n) => (
                        <DropdownMenuItem
                          key={n.id}
                          className={cn("flex-col items-start gap-0.5 py-2.5 cursor-pointer", !n.readAt && "bg-primary/5")}
                          onSelect={() => { void markNotificationRead(n); }}
                        >
                          <span className="flex w-full items-center justify-between gap-2">
                            <span className="text-sm font-semibold">{n.title}</span>
                            {!n.readAt && <span className="h-2 w-2 rounded-full bg-primary shrink-0" aria-label="خوانده‌نشده" />}
                          </span>
                          <span className="text-xs text-muted-foreground line-clamp-2">{n.body}</span>
                        </DropdownMenuItem>
                      ))
                    ) : (
                      <div className="text-center text-sm text-muted-foreground py-6">اعلانی ندارید</div>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>

                {/* user menu */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button className="flex items-center gap-2 rounded-full p-1 pl-2 hover:bg-muted transition-colors" aria-label="منوی کاربری">
                      <Avatar className="h-8 w-8">
                        <AvatarFallback className="bg-primary/10 text-primary text-sm font-bold">
                          {(me.fullName ?? me.phone).slice(0, 1)}
                        </AvatarFallback>
                      </Avatar>
                      <span className="hidden sm:block text-sm font-medium max-w-28 truncate">{me.fullName ?? faNum(me.phone)}</span>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuLabel>
                      <div className="text-sm font-bold">{me.fullName ?? "کاربر ویلاسنتو"}</div>
                      <div className="text-xs text-muted-foreground font-normal">{faNum(me.phone)} · {ROLE_LABELS[me.role] ?? me.role}</div>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => navigate("/account")}><UserRound className="h-4 w-4 ml-2" /> پنل کاربری و آگهی‌های من</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => navigate("/favorites")}><Heart className="h-4 w-4 ml-2" /> علاقه‌مندی‌ها</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => navigate("/compare")}><GitCompareArrows className="h-4 w-4 ml-2" /> مقایسه املاک</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => navigate("/new-listing")}><PlusCircle className="h-4 w-4 ml-2" /> ثبت آگهی جدید</DropdownMenuItem>
                    {isAdmin && (
                      <DropdownMenuItem onClick={() => navigate("/admin")}><ShieldCheck className="h-4 w-4 ml-2" /> پنل مدیریت</DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => logout().then(() => toast.success("از حساب خارج شدید"))}>
                      <LogOut className="h-4 w-4 ml-2" /> خروج
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : (
              <Button onClick={() => openAuth()} className="font-bold">
                <UserPlus className="h-4 w-4 ml-1" />
                ورود | ثبت‌نام
              </Button>
            )}
          </div>
        </div>
      </header>
      <AuthDialog />
      <ThemeSettingsPanel open={themeOpen} onOpenChange={setThemeOpen} />
    </>
  );
}

/** Demo accounts hint — ONLY rendered when demo mode is enabled
 *  (DEMO_MODE env / site.demoMode setting; off in production by default) */
export function DemoHint() {
  const [hint, setHint] = useState(true);
  const { data: home } = useQuery({
    queryKey: ["home"],
    queryFn: () => api.get<{ demoMode?: boolean }>("/api/home"),
    staleTime: 5 * 60 * 1000,
  });
  useEffect(() => {
    const t = setTimeout(() => setHint(false), 15000);
    return () => clearTimeout(t);
  }, []);
  if (!home?.demoMode || !hint) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 max-w-72 rounded-xl border bg-card p-3 text-xs shadow-lg" dir="rtl">
      <button className="absolute top-1 left-1 text-muted-foreground hover:text-foreground" onClick={() => setHint(false)} aria-label="بستن">
        <X className="h-3.5 w-3.5" />
      </button>
      <div className="font-bold mb-1 flex items-center gap-1"><KeyRound className="h-3.5 w-3.5" /> حساب‌های آزمایشی (حالت نمایشی)</div>
      <div className="space-y-0.5 text-muted-foreground leading-5">
        <div>مدیر: {faNum("09120000001")}</div>
        <div>مشاور: {faNum("09120000002")}</div>
        <div>مالک: {faNum("09120000005")}</div>
        <div>کاربر: {faNum("09123456789")}</div>
      </div>
      <div className="mt-1 text-[10px] text-muted-foreground">رمز همه: {faNum("123456")} — با تب «ورود» و رمز عبور وارد شوید</div>
    </div>
  );
}

export function NotFoundInline({ title = "یافت نشد" }: { title?: string }) {
  return (
    <div className="text-center py-20 text-muted-foreground">
      <DialogDescription>{title}</DialogDescription>
    </div>
  );
}
