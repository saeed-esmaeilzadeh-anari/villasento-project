import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { cache } from "react";
import "./globals.css";
import "./map-fonts.css";
import { Toaster } from "@/components/ui/sonner";
import { QueryProvider } from "@/components/providers/QueryProvider";
import { AtmosphereSync } from "@/components/site/AtmosphereSync";
import { GoogleAnalyticsTracker } from "@/components/analytics/GoogleAnalyticsTracker";
import { GrowthFunnelTracker } from "@/components/analytics/GrowthFunnelTracker";
import { RetargetingEventTracker } from "@/components/analytics/RetargetingEventTracker";
import { PushOptInCard } from "@/components/retargeting/PushOptInCard";
import { SupportMount } from "@/components/site/support/SupportMount";
import { NavigationProgress } from "@/components/loading/NavigationProgress";
import { getAllSettings } from "@/server/settings";
import { organizationJsonLd, serializeJsonLd, siteUrl, websiteJsonLd } from "@/lib/seoJson";


const GOOGLE_ANALYTICS_ID = process.env.NEXT_PUBLIC_GOOGLE_ANALYTICS_ID?.trim();
const HAS_VALID_GOOGLE_ANALYTICS_ID = /^G-[A-Z0-9]+$/.test(GOOGLE_ANALYTICS_ID ?? "");

const FALLBACK = {
  title: "ویلاسنتو | خرید، فروش، رهن و اجاره باغ، ویلا و باغ‌ویلا",
  description:
    "ویلاسنتو مرجع تخصصی املاک تفریحی و مسکونی؛ آگهی‌های تأییدشده خرید و فروش، رهن کامل، رهن و اجاره باغ، ویلا، باغ‌ویلا با مشاوران معتمد و درخواست بازدید آنلاین.",
};

// Metadata and Organization JSON-LD both need site settings on the same
// request. React cache deduplicates the database read without persisting stale
// settings across separate requests.
const getSafeSiteSettings = cache(async (): Promise<Record<string, string>> => {
  try {
    return await getAllSettings();
  } catch {
    return {};
  }
});

/** Settings-driven metadata (falls back to safe defaults when DB is unavailable) */
export async function generateMetadata(): Promise<Metadata> {
  let siteName = "ویلاسنتو";
  let title = FALLBACK.title;
  let description = FALLBACK.description;
  let keywords: string[] = [
    "ویلاسنتو", "VillaSento", "خرید ویلا", "فروش ویلا", "اجاره ویلا", "خرید باغ", "خرید زمین", "املاک تفریحی",
  ];
  let googleVerification: string | undefined;
  let ogImage: string | undefined;

  const s = await getSafeSiteSettings();
  if (s["site.name"]) siteName = s["site.name"];
  if (s["seo.defaultTitle"]) title = s["seo.defaultTitle"];
  if (s["seo.defaultDescription"]) description = s["seo.defaultDescription"];
  if (s["seo.keywords"]) keywords = s["seo.keywords"].split(",").map((k) => k.trim()).filter(Boolean);
  if (s["seo.googleVerification"]) googleVerification = s["seo.googleVerification"];
  if (s["seo.ogImage"]) ogImage = s["seo.ogImage"];

  // Google Search Console verification: DB setting first, then the
  // GOOGLE_SITE_VERIFICATION environment variable (zero-host-config deploys).
  googleVerification =
    googleVerification ||
    process.env.GOOGLE_SITE_VERIFICATION?.trim() ||
    undefined;

  return {
    metadataBase: new URL(siteUrl("/")),
    title: { default: title, template: `%s | ${siteName}` },
    description,
    keywords,
    applicationName: siteName,
    authors: [{ name: siteName, url: siteUrl("/") }],
    creator: siteName,
    publisher: siteName,
    robots: {
      index: true,
      follow: true,
      googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
    },
    manifest: "/manifest.webmanifest",
    icons: { icon: "/icon.svg", apple: "/icon.svg" },
    alternates: { canonical: siteUrl("/") },
    ...(googleVerification ? { verification: { google: googleVerification } } : {}),
    openGraph: {
      title,
      description,
      type: "website",
      locale: "fa_IR",
      siteName,
      url: siteUrl("/"),
      images: [{ url: ogImage ?? "/og-cover.png", width: 1200, height: 630, alt: siteName }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImage ?? "/og-cover.png"],
    },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = {
  themeColor: "#173f35",
  width: "device-width",
  initialScale: 1,
};

/** Applies saved theme (mode/palette/fontsize/density/radius) BEFORE first paint — prevents FOUC */
const THEME_BOOTSTRAP = `(function(){try{var p=JSON.parse(localStorage.getItem("villasento-theme")||"null");if(p&&typeof p==="object"){var d=document.documentElement;var m=p.mode||"light";var dark=m==="dark";if(m==="system"){dark=window.matchMedia("(prefers-color-scheme: dark)").matches}else if(m==="auto"){var ds=Number(p.dayStart==null?7:p.dayStart),de=Number(p.dayEnd==null?19:p.dayEnd),h=new Date().getHours();var day=ds<=de?(h>=ds&&h<de):(h>=ds||h<de);dark=!day}d.classList.toggle("dark",dark);if(p.palette)d.setAttribute("data-palette",String(p.palette));if(p.fontSize)d.setAttribute("data-fontsize",String(p.fontSize));if(p.density)d.setAttribute("data-density",String(p.density));if(p.radius)d.setAttribute("data-radius",String(p.radius));if(p.palette==="custom"&&p.customColor&&/^#[0-9a-fA-F]{6}$/.test(p.customColor)){d.style.setProperty("--custom-primary",p.customColor)}}}catch(e){}})();`;

/** Yektanet analytics bootstrap — rendered as the FIRST child of <head> so it runs before everything else */
const YEKTANET_ANALYTICS = `!function (t, e, n) {
    t.yektanetAnalyticsObject = n, t[n] = t[n] || function () {
        t[n].q.push(arguments)
    }, t[n].q = t[n].q || [];
    var a = new Date, r = a.getFullYear().toString() + "0" + a.getMonth() + "0" + a.getDate() + "0" + a.getHours(),
        c = e.getElementsByTagName("script")[0], s = e.createElement("script");
    s.id = "ua-script-tTlTGuDY"; s.dataset.analyticsobject = n;
    s.async = 1; s.type = "text/javascript";
    s.src = "https://cdn.yektanet.ir/rg_woebegone/scripts_v3/tTlTGuDY/rg.complete.js?v=" + r, c.parentNode.insertBefore(s, c)
}(window, document, "yektanet");`;

/** Server-rendered JSON-LD so crawlers see it without executing JS */
async function SiteJsonLd() {
  const settings = await getSafeSiteSettings();
  const phone = settings["site.supportPhone"];
  const address = settings["site.address"];
  const org = organizationJsonLd(phone, address, siteUrl("/"));
  const website = websiteJsonLd();
  return (
    <>
      <script
        type="application/ld+json"
        id="vs-jsonld-org"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(org) }}
      />
      <script
        type="application/ld+json"
        id="vs-jsonld-website"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(website) }}
      />
    </>
  );
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa" dir="rtl" className="bg-background" suppressHydrationWarning>
      <head>
        {/* Yektanet analytics — keep it first inside the head so it runs before everything else. */}
        <script
          id="yektanet-analytics"
          dangerouslySetInnerHTML={{ __html: YEKTANET_ANALYTICS }}
        />
        <SiteJsonLd />
        {HAS_VALID_GOOGLE_ANALYTICS_ID && GOOGLE_ANALYTICS_ID ? (
          <>
            <script
              id="google-analytics-init"
              dangerouslySetInnerHTML={{
                __html: `window.dataLayer = window.dataLayer || []; window.gtag = window.gtag || function(){window.dataLayer.push(arguments);}; window.gtag("js", new Date()); window.gtag("config", "${GOOGLE_ANALYTICS_ID}", { send_page_view: false });`,
              }}
            />
            <Script
              src={`https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ANALYTICS_ID}`}
              strategy="afterInteractive"
            />
          </>
        ) : null}
      </head>
      <body className="vs-app-atmosphere antialiased bg-background text-foreground font-sans min-h-screen">
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
        <QueryProvider>
          <AtmosphereSync />
          <NavigationProgress />
          {HAS_VALID_GOOGLE_ANALYTICS_ID ? <GoogleAnalyticsTracker /> : null}
          <GrowthFunnelTracker />
          <RetargetingEventTracker />
          <PushOptInCard />
          {children}
          <SupportMount />
          <Toaster position="top-center" richColors closeButton dir="rtl" />
        </QueryProvider>
      </body>
    </html>
  );
}
