"use client";

import { api } from "@/lib/api";
import { useAuth, useCompare } from "@/lib/store";
import { ThemeSettingsPanel } from "@/components/theme/ThemeSettingsPanel";
import { Palette as PaletteIcon } from "lucide-react";
import { Link, navigate, useRoute } from "@/lib/router";
import { usePathname } from "next/navigation";
import { resolveNotificationRoute } from "@/lib/notificationLinks";
import { faNum, ROLE_LABELS, BRAND, telHref } from "@/lib/fa";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import Image from 'next/image';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { DialogDescription } from "@/components/ui/dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Heart, LogOut, Menu, Bell, Home, Search, Building2, ShieldCheck,
  LayoutDashboard, UserRound, KeyRound, Phone, X, GitCompareArrows,
  Newspaper, PlusCircle, CheckCheck, CalendarDays, ChevronDown,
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
  { label: "بلاگ", to: "/articles", icon: Newspaper },
];

/** مسیرهای تمیز سرور که نباید به hash-SPA بروند */
const CLEAN_ROUTE_TOS = ["/stay", "/l"];

const PRIMARY_MENU = [DEFAULT_MENU[0], DEFAULT_MENU[1], DEFAULT_MENU[4]];
const MORE_MENU = [DEFAULT_MENU[2], DEFAULT_MENU[3], DEFAULT_MENU[5]];

function navigateMenuItem(item: MenuItem) {
  if (CLEAN_ROUTE_TOS.some((path) =>
    item.to === path || item.to.startsWith(path + "/") || item.to.startsWith(path + "?")
  )) {
    window.location.assign(item.to);
    return;
  }
  navigate(item.to);
}

function NavLink({ item, className, onClick, active = false, showIcon = true }: {
  item: MenuItem;
  className?: string;
  onClick?: () => void;
  active?: boolean;
  showIcon?: boolean;
}) {
  const Icon = item.icon;
  const content = (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      {showIcon && Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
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
  const { data: notif, isLoading: notificationsLoading, isError: notificationsError, refetch: refetchNotifications } = useQuery<NotificationResponse>({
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

  const supportPhone = site?.supportPhone ?? "09356966365";
  const supportPhoneHref = telHref(supportPhone);
  const moreMenuActive = MORE_MENU.some(isMenuItemActive);

  return (
    <>
      {/* Skip-to-content: first focusable element on every page that mounts the
          header (WCAG 2.4.1 — bypass blocks); target lives next to each view */}
      <a
        href="#vs-main"
        className="sr-only focus:not-sr-only focus:absolute focus:right-4 focus:top-2 focus:z-[70] focus:rounded-xl focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-black focus:text-primary-foreground focus:shadow-lg"
      >
        پرش به محتوای اصلی
      </a>
      <header
        dir="rtl"
        className={cn(
          "vs-site-header border-b border-border/70 bg-background/85 shadow-[0_8px_30px_-26px_rgba(16,54,41,0.55)] backdrop-blur-xl",
          !isStatic && "sticky top-0 z-40 glass"
        )}
      >
        <div className="mx-auto flex h-16 max-w-[88rem] items-center justify-between gap-2 px-3 sm:gap-3 sm:px-5 lg:h-[4.5rem]">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-10 w-10 shrink-0 rounded-xl text-foreground/80 hover:bg-primary/5 hover:text-primary xl:hidden"
                  aria-label="باز کردن منوی سایت"
                >
                  <Menu className="h-5 w-5" aria-hidden="true" />
                </Button>
              </SheetTrigger>
              <SheetContent
                side="right"
                dir="rtl"
                className="flex w-[min(90vw,23rem)] max-w-[90vw] flex-col gap-0 border-l border-border/70 bg-background/95 p-0 shadow-2xl backdrop-blur-xl"
              >
                <div className="border-b border-border/70 bg-gradient-to-l from-primary/8 via-primary/[0.03] to-transparent px-5 pb-4 pt-5">
                  <div className="flex items-center gap-3 pr-10">
                    <Image
                      src="/icon.svg"
                      alt=""
                      width={42}
                      height={42}
                      className="h-10 w-10 shrink-0 rounded-xl object-contain"
                    />
                    <div className="min-w-0">
                      <SheetTitle className="text-base font-black text-primary">{BRAND}</SheetTitle>
                      <SheetDescription className="mt-0.5 text-xs">
                        دسترسی سریع به خدمات ویلاسنتو
                      </SheetDescription>
                    </div>
                  </div>
                </div>

                <nav aria-label="ناوبری اصلی موبایل" className="flex-1 space-y-2 overflow-y-auto p-3">
                  <p className="px-3 pt-1 text-[11px] font-bold text-muted-foreground">بازار املاک</p>
                  <div className="space-y-1">
                    {links.map((item) => {
                      const active = isMenuItemActive(item);
                      return (
                        <NavLink
                          key={item.to}
                          item={item}
                          active={active}
                          className={cn(
                            "flex min-h-11 items-center rounded-xl px-3 py-2.5 text-sm font-medium text-foreground/80 transition-colors hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 motion-reduce:transition-none",
                            active && "bg-primary/7 font-bold text-primary"
                          )}
                          onClick={() => setMobileOpen(false)}
                        />
                      );
                    })}
                  </div>

                  {me && (
                    <div className="mt-3 space-y-1 border-t border-border/70 pt-3">
                      <p className="px-3 pb-1 text-[11px] font-bold text-muted-foreground">حساب کاربری</p>
                      <Link
                        to="/account"
                        className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-foreground/80 transition-colors hover:bg-primary/5 hover:text-primary motion-reduce:transition-none"
                        onClick={() => setMobileOpen(false)}
                      >
                        <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {canPanel ? "پنل کاربری و آگهی‌های من" : "حساب من"}
                      </Link>
                      <Link
                        to="/favorites"
                        className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-foreground/80 transition-colors hover:bg-primary/5 hover:text-primary motion-reduce:transition-none"
                        onClick={() => setMobileOpen(false)}
                      >
                        <Heart className="h-4 w-4 shrink-0" aria-hidden="true" />
                        علاقه‌مندی‌ها
                      </Link>
                      <Link
                        to="/compare"
                        className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-foreground/80 transition-colors hover:bg-primary/5 hover:text-primary motion-reduce:transition-none"
                        onClick={() => setMobileOpen(false)}
                      >
                        <GitCompareArrows className="h-4 w-4 shrink-0" aria-hidden="true" />
                        مقایسه املاک {compareCount > 0 && `(${faNum(compareCount)})`}
                      </Link>
                      {isAdmin && (
                        <Link
                          to="/admin"
                          className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-foreground/80 transition-colors hover:bg-primary/5 hover:text-primary motion-reduce:transition-none"
                          onClick={() => setMobileOpen(false)}
                        >
                          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                          پنل مدیریت
                        </Link>
                      )}
                    </div>
                  )}
                </nav>

                <div className="space-y-3 border-t border-border/70 bg-muted/20 p-4">
                  <Link
                    to="/new-listing"
                    className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-bold text-primary-foreground shadow-sm shadow-primary/15 transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 motion-reduce:transition-none"
                    onClick={() => setMobileOpen(false)}
                  >
                    <PlusCircle className="h-4 w-4" aria-hidden="true" />
                    ثبت آگهی رایگان
                  </Link>

                  {!me && (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11 w-full rounded-xl border-border/80 bg-background font-bold"
                      onClick={() => { setMobileOpen(false); openAuth(); }}
                    >
                      <UserRound className="h-4 w-4" aria-hidden="true" />
                      ورود یا ثبت‌نام
                    </Button>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="h-10 rounded-xl border-border/70 bg-background text-xs"
                      onClick={() => { setMobileOpen(false); setThemeOpen(true); }}
                    >
                      <PaletteIcon className="h-4 w-4" aria-hidden="true" />
                      تنظیمات ظاهری
                    </Button>
                    <a
                      href={supportPhoneHref}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border/70 bg-background px-2 text-xs font-semibold text-foreground transition-colors hover:border-primary/30 hover:text-primary motion-reduce:transition-none"
                    >
                      <Phone className="h-4 w-4" aria-hidden="true" />
                      تماس با ما
                    </a>
                  </div>
                </div>
              </SheetContent>
            </Sheet>

            <Link
              to="/"
              className="group flex shrink-0 items-center gap-2 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2"
              aria-label="ویلاسنتو — صفحه اصلی"
            >
              <Image
                src="/icon.svg"
                alt="لوگوی ویلاسنتو"
                width={40}
                height={40}
                priority
                className="h-9 w-9 shrink-0 object-contain transition-transform duration-200 group-hover:scale-[1.03] sm:h-10 sm:w-10 motion-reduce:transition-none"
              />
              <span className="hidden whitespace-nowrap text-lg font-black tracking-tight text-primary sm:block sm:text-xl">
                {BRAND}
              </span>
            </Link>

            <nav aria-label="ناوبری اصلی دسکتاپ" className="mr-2 hidden items-center gap-0.5 xl:flex 2xl:mr-5">
              {PRIMARY_MENU.map((item) => {
                const active = isMenuItemActive(item);
                return (
                  <NavLink
                    key={item.to}
                    item={item}
                    active={active}
                    showIcon={false}
                    className={cn(
                      "rounded-xl px-3 py-2.5 text-sm font-semibold text-foreground/75 transition-colors duration-150 hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 motion-reduce:transition-none",
                      active && "bg-primary/5 text-primary"
                    )}
                  />
                );
              })}

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      "inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-foreground/75 transition-colors duration-150 hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 motion-reduce:transition-none",
                      moreMenuActive && "bg-primary/5 text-primary"
                    )}
                    aria-label="نمایش سایر بخش‌های سایت"
                  >
                    سایر بخش‌ها
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" sideOffset={10} className="w-64 rounded-2xl border-border/70 p-2 shadow-xl">
                  <DropdownMenuLabel className="px-3 py-2 text-xs font-bold text-muted-foreground">
                    دسترسی به سایر بخش‌ها
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {MORE_MENU.map((item) => {
                    const Icon = item.icon;
                    return (
                      <DropdownMenuItem
                        key={item.to}
                        className={cn(
                          "min-h-10 gap-3 rounded-xl px-3 py-2.5 text-sm",
                          isMenuItemActive(item) && "bg-primary/5 font-semibold text-primary"
                        )}
                        onSelect={() => navigateMenuItem(item)}
                      >
                        {Icon && <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
                        {item.label}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <a
              href={supportPhoneHref}
              className="hidden items-center gap-2 rounded-xl px-2.5 py-2 text-primary transition-colors hover:bg-primary/5 motion-reduce:transition-none 2xl:flex"
              aria-label="تماس با ویلاسنتو"
            >
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/8">
                <Phone className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="flex flex-col items-start leading-tight">
                <span className="text-[10px] font-medium text-muted-foreground">پشتیبانی</span>
                <span dir="ltr" className="text-xs font-bold">{faNum(supportPhone)}</span>
              </span>
            </a>

            <Button asChild size="icon" className="hidden h-10 w-10 rounded-xl shadow-sm shadow-primary/15 sm:inline-flex md:hidden">
              <Link to="/new-listing" aria-label="ثبت آگهی رایگان">
                <PlusCircle className="h-4.5 w-4.5" aria-hidden="true" />
              </Link>
            </Button>
            <Button
              asChild
              size="sm"
              className="hidden h-10 rounded-xl px-4 font-bold shadow-sm shadow-primary/15 transition-all hover:-translate-y-px hover:shadow-md motion-reduce:transform-none motion-reduce:transition-none md:inline-flex"
            >
              <Link to="/new-listing">
                <PlusCircle className="h-4 w-4" aria-hidden="true" />
                ثبت آگهی رایگان
              </Link>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="hidden h-10 w-10 rounded-xl text-muted-foreground hover:bg-primary/5 hover:text-primary sm:inline-flex"
              aria-label="تنظیمات ظاهری"
              onClick={() => setThemeOpen(true)}
            >
              <PaletteIcon className="h-4.5 w-4.5" aria-hidden="true" />
            </Button>

            {loading ? (
              <div className="h-9 w-9 animate-pulse rounded-xl bg-muted" role="status" aria-label="در حال بارگذاری حساب کاربری" />
            ) : me ? (
              <>
                <Button
                  asChild
                  variant="ghost"
                  size="icon"
                  className="relative hidden h-10 w-10 rounded-xl text-muted-foreground hover:bg-primary/5 hover:text-primary lg:inline-flex"
                  aria-label="مقایسه املاک"
                >
                  <Link to="/compare">
                    <GitCompareArrows className="h-4.5 w-4.5" aria-hidden="true" />
                    {compareCount > 0 && (
                      <span className="absolute -left-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] text-primary-foreground">
                        {faNum(compareCount)}
                      </span>
                    )}
                  </Link>
                </Button>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="relative h-10 w-10 rounded-xl text-muted-foreground hover:bg-primary/5 hover:text-primary"
                      aria-label={notif?.unread ? `اعلان‌ها، ${faNum(notif.unread)} خوانده‌نشده` : "اعلان‌ها"}
                    >
                      <Bell className="h-4.5 w-4.5" aria-hidden="true" />
                      {!!notif?.unread && (
                        <span className="absolute -left-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] text-white">
                          {faNum(notif.unread)}
                        </span>
                      )}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" sideOffset={10} className="max-h-96 w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl p-2 shadow-xl">
                    <DropdownMenuLabel className="px-3 py-2">اعلان‌ها</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {!!notif?.unread && (
                      <>
                        <DropdownMenuItem
                          className="flex min-h-10 items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-primary"
                          onSelect={() => { void markAllNotificationsRead(); }}
                        >
                          <CheckCheck className="h-4 w-4" aria-hidden="true" />
                          همه اعلان‌ها خوانده‌شده علامت‌گذاری شوند
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                      </>
                    )}
                    {notificationsLoading ? (
                      <div className="py-6 text-center text-sm text-muted-foreground">در حال دریافت اعلان‌ها…</div>
                    ) : notificationsError && !notif ? (
                      <div className="px-3 py-4 text-center">
                        <p className="text-xs font-bold text-foreground">دریافت اعلان‌ها ناموفق بود</p>
                        <button
                          type="button"
                          className="mt-2 rounded-lg border px-3 py-1.5 text-xs font-bold text-primary transition-colors hover:bg-primary/5"
                          onClick={() => void refetchNotifications()}
                        >
                          تلاش دوباره
                        </button>
                      </div>
                    ) : notif?.items?.length ? (
                      notif.items.map((notification) => (
                        <DropdownMenuItem
                          key={notification.id}
                          className={cn(
                            "flex cursor-pointer flex-col items-start gap-1 rounded-xl px-3 py-2.5",
                            !notification.readAt && "bg-primary/5"
                          )}
                          onSelect={() => { void markNotificationRead(notification); }}
                        >
                          <span className="flex w-full items-center justify-between gap-2">
                            <span className="text-sm font-semibold">{notification.title}</span>
                            {!notification.readAt && (
                              <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="خوانده‌نشده" />
                            )}
                          </span>
                          <span className="line-clamp-2 text-xs text-muted-foreground">{notification.body}</span>
                        </DropdownMenuItem>
                      ))
                    ) : (
                      <div className="py-6 text-center text-sm text-muted-foreground">اعلانی ندارید</div>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="flex h-10 max-w-48 items-center gap-2 rounded-full border border-transparent py-1 pl-2 pr-1 transition-colors hover:border-border/70 hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 motion-reduce:transition-none"
                      aria-label="باز کردن منوی حساب کاربری"
                    >
                      <Avatar className="h-8 w-8 shrink-0">
                        <AvatarFallback className="bg-primary/10 text-sm font-bold text-primary">
                          {(me.fullName ?? me.phone).slice(0, 1)}
                        </AvatarFallback>
                      </Avatar>
                      <span className="hidden max-w-28 truncate text-sm font-semibold text-foreground/85 xl:block">
                        {me.fullName ?? faNum(me.phone)}
                      </span>
                      <ChevronDown className="hidden h-3.5 w-3.5 text-muted-foreground xl:block" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" sideOffset={10} className="w-64 rounded-2xl p-2 shadow-xl">
                    <DropdownMenuLabel className="px-3 py-2.5">
                      <div className="text-sm font-bold">{me.fullName ?? "کاربر ویلاسنتو"}</div>
                      <div className="mt-1 text-xs font-normal text-muted-foreground">
                        {faNum(me.phone)} · {ROLE_LABELS[me.role] ?? me.role}
                      </div>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="min-h-10 rounded-xl px-3" onSelect={() => navigate("/account")}>
                      <LayoutDashboard className="ml-2 h-4 w-4" aria-hidden="true" />
                      پنل کاربری و آگهی‌های من
                    </DropdownMenuItem>
                    <DropdownMenuItem className="min-h-10 rounded-xl px-3" onSelect={() => navigate("/favorites")}>
                      <Heart className="ml-2 h-4 w-4" aria-hidden="true" />
                      علاقه‌مندی‌ها
                    </DropdownMenuItem>
                    <DropdownMenuItem className="min-h-10 rounded-xl px-3" onSelect={() => navigate("/compare")}>
                      <GitCompareArrows className="ml-2 h-4 w-4" aria-hidden="true" />
                      مقایسه املاک
                    </DropdownMenuItem>
                    <DropdownMenuItem className="min-h-10 rounded-xl px-3" onSelect={() => navigate("/new-listing")}>
                      <PlusCircle className="ml-2 h-4 w-4" aria-hidden="true" />
                      ثبت آگهی جدید
                    </DropdownMenuItem>
                    {isAdmin && (
                      <DropdownMenuItem className="min-h-10 rounded-xl px-3" onSelect={() => navigate("/admin")}>
                        <ShieldCheck className="ml-2 h-4 w-4" aria-hidden="true" />
                        پنل مدیریت
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="min-h-10 rounded-xl px-3 text-destructive focus:text-destructive"
                      onSelect={() => { void logout().then(() => toast.success("از حساب خارج شدید")); }}
                    >
                      <LogOut className="ml-2 h-4 w-4" aria-hidden="true" />
                      خروج از حساب
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 rounded-xl border-border/80 bg-card/70 px-2.5 text-xs font-bold text-foreground shadow-none hover:border-primary/30 hover:bg-primary/5 hover:text-primary sm:text-sm"
                onClick={() => openAuth()}
              >
                <UserRound className="h-4 w-4" aria-hidden="true" />
                ورود / ثبت‌نام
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
