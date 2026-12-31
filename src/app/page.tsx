"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRoute } from "@/lib/router";
import { resolveInternalRoute } from "@/lib/internalRoutes";
import { useAuth, useHistory, useCompare } from "@/lib/store";
import { ThemeProvider, themeUserChanged } from "@/components/theme/ThemeProvider";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Header, DemoHint } from "@/components/site/Header";
import { AssistantWidget } from "@/components/site/AssistantWidget";
import { Footer } from "@/components/site/Footer";
// Split route views into separate client chunks. The public home page remains
// server-renderable, while less frequently used flows are downloaded on demand.
function RouteLoading() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8" role="status" aria-live="polite">
      <div className="h-7 w-44 animate-pulse rounded-lg bg-muted" />
      <div className="mt-4 h-40 animate-pulse rounded-2xl bg-muted" />
      <span className="sr-only">در حال بارگذاری صفحه...</span>
    </div>
  );
}

const HomeView = dynamic(() => import("@/views/HomeView").then((m) => m.HomeView), { loading: RouteLoading });
const SearchView = dynamic(() => import("@/views/SearchView").then((m) => m.SearchView), { loading: RouteLoading });
const PropertyView = dynamic(() => import("@/views/PropertyView").then((m) => m.PropertyView), { loading: RouteLoading });
const ListingForm = dynamic(() => import("@/views/ListingForm").then((m) => m.ListingForm), { loading: RouteLoading });
const AccountView = dynamic(() => import("@/views/AccountView").then((m) => m.AccountView), { loading: RouteLoading });
const FavoritesView = dynamic(() => import("@/views/AccountView").then((m) => m.FavoritesView), { loading: RouteLoading });
const ConversationView = dynamic(() => import("@/views/AccountView").then((m) => m.ConversationView), { loading: RouteLoading });
const CompareView = dynamic(() => import("@/views/CompareView").then((m) => m.CompareView), { loading: RouteLoading });
const ArticlesView = dynamic(() => import("@/views/ArticlesView").then((m) => m.ArticlesView), { loading: RouteLoading });
const ArticleView = dynamic(() => import("@/views/ArticlesView").then((m) => m.ArticleView), { loading: RouteLoading });
const AdminView = dynamic(() => import("@/views/AdminView").then((m) => m.AdminView), { loading: RouteLoading });
const CmsPageView = dynamic(() => import("@/views/CmsPageView").then((m) => m.CmsPageView), { loading: RouteLoading });
const NotFoundView = dynamic(() => import("@/views/CmsPageView").then((m) => m.NotFoundView), { loading: RouteLoading });
const RequestsView = dynamic(() => import("@/views/RequestsView").then((m) => m.RequestsView), { loading: RouteLoading });

function AppShell() {
  const route = useRoute();
  const { fetchMe, openAuth, me } = useAuth();
  const pushHistory = useHistory((s) => s.push);

  useEffect(() => {
    // Controlled zustand persistence: both persisted stores use skipHydration,
    // so localStorage values are merged ONLY after React hydration — the first
    // client render always matches the server markup (no badge/count mismatch).
    useCompare.persist.rehydrate();
    useHistory.persist.rehydrate();
    fetchMe();
  }, [fetchMe]);

  // restore per-user theme preferences from the database on login/logout
  const meId = useAuth((s) => s.me?.id ?? null);
  useEffect(() => {
    themeUserChanged(meId);
  }, [meId]);

  // warn once when the (bootstrap) admin must change the initial password
  const mustChange = useAuth((s) => s.me?.mustChangePassword ?? false);
  useEffect(() => {
    if (mustChange) toast.warning("برای امنیت حساب، لطفاً رمز عبور اولیه را تغییر دهید (پنل کاربری → تغییر رمز)");
  }, [mustChange]);

  // auto-open auth when redirected with ?auth=1
  useEffect(() => {
    if (route.params.get("auth") === "1") openAuth();
     
  }, [route.params]);

  // Legacy hash links for server-rendered pages must open the canonical URL.
  useEffect(() => {
    const query = route.params.toString();
    const resolved = resolveInternalRoute(route.path + (query ? `?${query}` : ""));
    if (!resolved || resolved.kind !== "page") return;
    const current = window.location.pathname + window.location.search;
    if (current !== resolved.href || window.location.hash) {
      window.location.replace(resolved.href);
    }
  }, [route.path, route.params]);

  const path = route.path;

  const isPanel = path.startsWith("/host") || path.startsWith("/admin") || path.startsWith("/account") || path.startsWith("/new-listing");

  let view: React.ReactNode;
  if (path === "/" || path === "") view = <HomeView />;
  else if (path === "/search") view = <SearchView />;
  else if (/^\/property\/[^/]+$/.test(path)) view = <PropertyView />;
  else if (path === "/new-listing") view = <ListingForm />;
  else if (/^\/new-listing\/[^/]+$/.test(path)) view = <ListingForm editId={path.split("/")[2]} />;
  else if (path === "/compare") view = <CompareView />;
  else if (path === "/requests") view = <RequestsView />;
  else if (path === "/favorites") view = <FavoritesView />;
  else if (path === "/articles") view = <ArticlesView />;
  else if (/^\/article\/[^/]+$/.test(path)) view = <ArticleView slug={path.split("/")[2]} />;
  else if (/^\/page\/[^/]+$/.test(path)) view = <CmsPageView />;
  else if (path === "/account" || /^\/account\/[a-z-]+$/.test(path)) view = <AccountView tab={path === "/account" ? route.params.get("tab") ?? undefined : path.split("/")[2]} />;
  else if (/^\/account\/messages\/[^/]+$/.test(path)) view = <ConversationView id={path.split("/")[3]} />;
  else if (/^\/admin(\/[a-z-]+)?$/.test(path)) view = <AdminView section={path === "/admin" ? undefined : path.split("/")[2]} />;
  else view = <NotFoundView />;

  return (
    <div className="vs-app-atmosphere min-h-screen flex flex-col bg-background">
      <Header />
      <main id="vs-main" tabIndex={-1} className="flex-1 outline-none">{view}</main>
      <AssistantWidget />
      <Footer />
      {!isPanel && <DemoHint />}
    </div>
  );
}

/** Small effect-holder: runs side-effects that need `me` (kept out of AppShell render) */
function HistorySync() {
  const me = useAuth((s) => s.me);
  const ids = useHistory((s) => s.ids);
  useEffect(() => {
    // fire-and-forget: refresh favourites badge etc. — reserved for future sync
    if (me && ids.length > 0) {
      api.get(`/api/properties?ids=${ids.slice(0, 4).join(",")}`).catch(() => {});
    }
     
  }, [me?.id]);
  return null;
}

export default function Page() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: 1, refetchOnWindowFocus: false },
        },
      })
  );
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider />
      <AppShell />
      <HistorySync />
    </QueryClientProvider>
  );
}
