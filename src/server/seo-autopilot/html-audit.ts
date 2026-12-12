import type {
  SeoFindingSeverity,
  SeoPageAuditInput,
  SeoPageAuditResult,
  SeoRuleFinding,
} from "./types";

function attributes(tag: string): Record<string, string> {
  const result: Record<string, string> = {};
  const pattern = /([:\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(tag)) !== null) {
    const key = match[1].toLowerCase();
    result[key] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return result;
}

function textOnly(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function findMetaContent(html: string, name: string): string {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const attrs = attributes(tag);
    // Open Graph uses property=, classic meta uses name=.
    if ((attrs.name ?? "").toLowerCase() === name.toLowerCase() || (attrs.property ?? "").toLowerCase() === name.toLowerCase()) {
      return attrs.content ?? "";
    }
  }
  return "";
}

function pushFinding(
  findings: SeoRuleFinding[],
  input: SeoPageAuditInput,
  ruleId: string,
  severity: SeoFindingSeverity,
  title: string,
  description: string,
  recommendation: string,
  evidence: SeoRuleFinding["evidence"] = {},
) {
  findings.push({
    ruleId,
    severity,
    title,
    description,
    recommendation,
    url: input.url,
    evidence,
  });
}

function collectInternalLinks(html: string, pageUrl: URL, siteOrigin: string): string[] {
  const anchors = html.match(/<a\b[^>]*>/gi) ?? [];
  const found = new Set<string>();

  for (const anchor of anchors) {
    const href = attributes(anchor).href?.trim();
    if (!href || href.startsWith("#")) continue;

    try {
      const resolved = new URL(href, pageUrl);
      if (
        (resolved.protocol === "http:" || resolved.protocol === "https:") &&
        resolved.origin === siteOrigin
      ) {
        resolved.hash = "";
        found.add(resolved.toString());
      }
    } catch {
      // Invalid links are ignored by this parser. A separate link-check phase
      // can report malformed href values with their source-page evidence.
    }
  }

  return [...found];
}

/**
 * Deterministic HTML checks only. This function never mutates content and
 * never treats a heuristic threshold as a Google ranking factor.
 */
export function auditSeoHtmlPage(input: SeoPageAuditInput): SeoPageAuditResult {
  if (!Number.isInteger(input.status) || input.status < 100 || input.status > 599) {
    throw new RangeError("HTTP status must be an integer between 100 and 599");
  }

  let pageUrl: URL;
  let originUrl: URL;
  try {
    pageUrl = new URL(input.url);
    originUrl = new URL(input.siteOrigin);
  } catch {
    throw new TypeError("Page URL and siteOrigin must be valid absolute URLs");
  }

  if (pageUrl.origin !== originUrl.origin) {
    throw new TypeError("Page URL must belong to siteOrigin");
  }
  if (originUrl.pathname !== "/" || originUrl.search || originUrl.hash) {
    throw new TypeError("siteOrigin must contain only the site origin");
  }
  if (typeof input.html !== "string") {
    throw new TypeError("HTML response must be a string");
  }

  const findings: SeoRuleFinding[] = [];
  const html = input.html;
  // Metadata/canonical/content extraction is only meaningful on a real
  // content page; error/redirect bodies would produce meaningless metrics.
  const isContentPage = input.status >= 200 && input.status < 300;
  const titleTags = isContentPage ? html.match(/<title\b[^>]*>[\s\S]*?<\/title\s*>/gi) ?? [] : [];
  const titleMatch = isContentPage ? /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html) : null;
  const title = titleMatch ? textOnly(titleMatch[1]) : "";
  const description = isContentPage ? textOnly(findMetaContent(html, "description")) : "";
  const canonicalTags = isContentPage
    ? (html.match(/<link\b[^>]*>/gi) ?? []).filter((tag) => {
        const rel = (attributes(tag).rel ?? "").toLowerCase().split(/\s+/);
        return rel.includes("canonical");
      })
    : [];
  const canonicalHref = canonicalTags.length ? attributes(canonicalTags[0]).href ?? "" : "";
  const robots = findMetaContent(html, "robots").toLowerCase();
  const h1Count = isContentPage ? (html.match(/<h1\b[^>]*>/gi) ?? []).length : 0;
  const imageTags = isContentPage ? html.match(/<img\b[^>]*>/gi) ?? [] : [];
  const missingAlt = imageTags.filter((tag) => {
    const attrs = attributes(tag);
    return attrs.alt == null || attrs.alt.trim() === "";
  }).length;

  const jsonLdBlocks = isContentPage
    ? [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
        .filter((match) => (attributes(match[0]).type ?? "").toLowerCase() === "application/ld+json")
    : [];
  let invalidJsonLdBlocks = 0;
  for (const block of jsonLdBlocks) {
    try {
      JSON.parse(block[2].trim());
    } catch {
      invalidJsonLdBlocks++;
    }
  }
  if (invalidJsonLdBlocks > 0) {
    pushFinding(
      findings, input, "schema.jsonld.invalid", "MEDIUM",
      "JSON-LD نامعتبر پیدا شد",
      `${invalidJsonLdBlocks} بلوک از ${jsonLdBlocks.length} بلوک JSON-LD قابل Parse نیست.`,
      "داده ساختاریافته را از منبع صفحه بازسازی و با محتوای قابل مشاهده تطبیق دهید.",
      { invalidJsonLdBlocks, jsonLdBlocks: jsonLdBlocks.length },
    );
  }

  if (input.status >= 400) {
    pushFinding(
      findings, input, "http.error", "HIGH",
      "صفحه پاسخ خطای HTTP می‌دهد",
      `درخواست صفحه با وضعیت HTTP ${input.status} پاسخ داده است.`,
      "علت خطا را بررسی کنید؛ پیش از هر تغییر مسیر یا حذف صفحه، وجود محتوا و لینک‌های ورودی را بررسی کنید.",
      { status: input.status },
    );
  } else if (input.status >= 300) {
    pushFinding(
      findings, input, "http.redirect", "MEDIUM",
      "URL بررسی‌شده Redirect می‌دهد",
      `درخواست صفحه با وضعیت HTTP ${input.status} پاسخ داده است.`,
      "بررسی کنید لینک‌های داخلی و Sitemap مستقیماً به URL نهایی و Canonical اشاره کنند.",
      { status: input.status },
    );
  }

  // Metadata/canonical/content rules are only meaningful on a real content
  // page. Error and redirect responses legitimately lack title/canonical/H1
  // and would otherwise flood the findings list (and linger OPEN forever,
  // because only 200 pages are reconciled) — so a non-2xx response produces
  // ONLY the http.* finding above (plus noindex-in-sitemap when present).
  if (isContentPage) {
    if (!title) {
      pushFinding(
        findings, input, "metadata.title.missing", "HIGH",
        "عنوان SEO وجود ندارد",
        "تگ title در HTML صفحه پیدا نشد یا خالی است.",
        "یک عنوان دقیق و اختصاصی بر اساس نوع صفحه و اطلاعات واقعی آن پیشنهاد و پس از تأیید مدیر ثبت کنید.",
      );
    } else if (title.length > 70) {
      pushFinding(
        findings, input, "metadata.title.long", "LOW",
        "عنوان SEO نسبتاً طولانی است",
        "طول عنوان از آستانه بررسی داخلی ۷۰ نویسه بیشتر است؛ این آستانه تضمین‌کننده نحوه نمایش گوگل نیست.",
        "عنوان را از نظر تکرار و وضوح بازبینی کنید؛ صرفاً برای رسیدن به عدد ثابت، اطلاعات مفید را حذف نکنید.",
        { titleLength: title.length },
      );
    }

    if (titleTags.length > 1) {
      pushFinding(
        findings, input, "metadata.title.multiple", "HIGH",
        "بیش از یک تگ title در صفحه وجود دارد",
        `تعداد تگ‌های title پیدا شده: ${titleTags.length}. موتورهای جست‌وجو ممکن است عنوان نامعتبر انتخاب کنند.`,
        "ساختار قالب صفحه را اصلاح کنید تا فقط یک تگ title معتبر باقی بماند؛ این اصلاح نیازمند بررسی مدیر است.",
        { titleCount: titleTags.length },
      );
    }

    if (!description) {
      pushFinding(
        findings, input, "metadata.description.missing", "MEDIUM",
        "Meta Description وجود ندارد",
        "توضیحات متا در HTML صفحه پیدا نشد یا خالی است.",
        "توضیحی یکتا و دقیق بر مبنای محتوای واقعی صفحه تهیه کنید؛ آن را برای تأیید مدیر نگه دارید.",
      );
    } else if (description.length > 180) {
      pushFinding(
        findings, input, "metadata.description.long", "LOW",
        "توضیحات متا نسبتاً طولانی است",
        "طول توضیحات از آستانه بررسی داخلی ۱۸۰ نویسه بیشتر است؛ گوگل ممکن است متن دیگری نمایش دهد.",
        "توضیح را از نظر تکرار و انتقال ارزش اصلی صفحه بازبینی کنید.",
        { descriptionLength: description.length },
      );
    }

    if (!canonicalHref) {
      pushFinding(
        findings, input, "canonical.missing", "HIGH",
        "Canonical وجود ندارد",
        "تگ rel=canonical در HTML صفحه پیدا نشد.",
        "URL مرجع را بررسی کنید؛ تغییر Canonical فقط پس از تأیید مدیر انجام شود.",
      );
    } else {
      if (canonicalTags.length > 1) {
        pushFinding(
          findings, input, "canonical.duplicate", "HIGH",
          "بیش از یک تگ Canonical در صفحه وجود دارد",
          `تعداد تگ‌های rel=canonical پیدا شده: ${canonicalTags.length}.`,
          "فقط یک Canonical قطعی باید باقی بماند؛ انتخاب نسخه درست نیازمند بررسی مدیر است.",
          { canonicalCount: canonicalTags.length },
        );
      }
      try {
        const canonical = new URL(canonicalHref, pageUrl);
        if (canonical.origin !== originUrl.origin) {
          pushFinding(
            findings, input, "canonical.offsite", "HIGH",
            "Canonical به دامنه دیگری اشاره می‌کند",
            "مقصد Canonical خارج از دامنه اصلی سایت است.",
            "مالکیت و قصد انتقال سیگنال را بررسی کنید؛ این مورد به‌صورت خودکار اصلاح نمی‌شود.",
            { canonical: canonical.toString() },
          );
        } else if (canonical.pathname !== pageUrl.pathname) {
          pushFinding(
            findings, input, "canonical.mismatch", "HIGH",
            "Canonical با مسیر صفحه یکسان نیست",
            "مسیر URL مرجع با مسیر صفحه فعلی تفاوت دارد.",
            "نسخه‌های تکراری، اسلاگ و مقصد نهایی را بررسی کنید؛ تغییر Canonical نیازمند تأیید مدیر است.",
            { canonical: canonical.toString(), requestedPath: pageUrl.pathname },
          );
        }
      } catch {
        pushFinding(
          findings, input, "canonical.invalid", "HIGH",
          "Canonical معتبر نیست",
          "مقدار href در تگ Canonical یک URL معتبر نیست.",
          "URL مرجع را از منبع معتبر بازسازی و قبل از انتشار بررسی کنید.",
          { canonical: canonicalHref },
        );
      }
    }

    if (input.sitemapListed && /(?:^|[,\s])noindex(?:$|[,\s])/i.test(robots)) {
      pushFinding(
        findings, input, "indexability.noindex_in_sitemap", "HIGH",
        "صفحه noindex در Sitemap قرار دارد",
        "صفحه در فهرست Sitemap گزارش شده اما robots meta شامل noindex است.",
        "منطق Sitemap و وضعیت Indexability را با هم تطبیق دهید؛ حذف یا تغییر noindex خودکار نیست.",
        { robots, sitemapListed: true },
      );
    }

    if (h1Count === 0) {
      pushFinding(
        findings, input, "content.h1.missing", "MEDIUM",
        "عنوان اصلی H1 پیدا نشد",
        "در HTML صفحه هیچ تگ H1 وجود ندارد.",
        "ساختار محتوای صفحه را بازبینی کنید و در صورت نیاز یک عنوان اصلی توصیفی اضافه کنید.",
      );
    } else if (h1Count > 1) {
      pushFinding(
        findings, input, "content.h1.multiple", "LOW",
        "بیش از یک H1 در صفحه وجود دارد",
        `تعداد H1های پیدا شده: ${h1Count}.`,
        "سلسله‌مراتب Headingها را برای خوانایی و ساختار معنایی بازبینی کنید؛ چند H1 به‌تنهایی اثبات‌کننده افت رتبه نیست.",
        { h1Count },
      );
    }

    if (missingAlt > 0) {
      pushFinding(
        findings, input, "images.alt.missing", "MEDIUM",
        "تصویر بدون Alt معنادار پیدا شد",
        `${missingAlt} تصویر فاقد ویژگی alt یا دارای alt خالی است.`,
        "برای هر تصویر، متن جایگزین را فقط از محتوای قابل اعتماد همان تصویر تهیه کنید؛ از حدس‌زدن ویژگی ملک خودداری کنید.",
        { imageCount: imageTags.length, imagesMissingAlt: missingAlt },
      );
    }

    // Invalid heading hierarchy: the first heading on the page should be the H1.
    const firstHeadingMatch = /<h([1-6])\b[^>]*>/i.exec(html);
    if (firstHeadingMatch && firstHeadingMatch[1] !== "1") {
      pushFinding(
        findings, input, "content.heading_hierarchy", "LOW",
        "سلسله‌مراتب Headingها از H1 شروع نمی‌شود",
        `اولین Heading صفحه H${firstHeadingMatch[1]} است؛ ساختار استاندارد با H1 آغاز می‌شود.`,
        "ترتیب Headingها را بازبینی کنید تا ساختار معنایی صفحه واضح باشد.",
        { firstHeadingLevel: "H" + firstHeadingMatch[1] },
      );
    }

    // Social metadata (Open Graph) — report only what is actually missing.
    const ogMissing: string[] = [];
    if (!findMetaContent(html, "og:title")) ogMissing.push("og:title");
    if (!findMetaContent(html, "og:description")) ogMissing.push("og:description");
    if (!findMetaContent(html, "og:image")) ogMissing.push("og:image");
    if (ogMissing.length > 0) {
      pushFinding(
        findings, input, "social.og.missing", "LOW",
        "فراداده Open Graph ناقص است",
        `این ویژگی‌های OG در صفحه پیدا نشد: ${ogMissing.join("، ")}.`,
        "فراداده اشتراک‌گذاری اجتماعی را بر اساس محتوای واقعی صفحه تکمیل کنید.",
        { missingOpenGraph: ogMissing.join(",") },
      );
    }

  }

  const internalLinks = collectInternalLinks(html, pageUrl, originUrl.origin);
  return {
    findings,
    internalLinks,
    metrics: {
      titleLength: title.length,
      descriptionLength: description.length,
      h1Count,
      imageCount: imageTags.length,
      imagesMissingAlt: missingAlt,
      jsonLdBlocks: jsonLdBlocks.length,
      invalidJsonLdBlocks,
      internalLinks: internalLinks.length,
    },
  };
}
