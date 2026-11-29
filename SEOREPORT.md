# گزارش پیاده‌سازی SEO حرفه‌ای — ویلاسنتو

شاخه: `feature/comprehensive-seo-optimization` · تاریخ: 2026-11-28 · Build تست‌شده: `j-KjblXXxHiwGt1GdvrTC`

## ۱) وضعیت SEO قبل از تغییرات

سابقه فنی پروژه قوی بود: Sitemap پویا از دیتابیس با آستانه‌های کیفیت (حداقل ۳ آگهی)، robots.txt استاندارد، canonical و OG/Twitter در همه صفحات SSR، JSON-LD (RealEstateAgent، WebSite، BreadcrumbList، RealEstateListing، FAQPage)، صفحات منطقه/شهر با gating واقعی. نقص اصلی: **نبود هیچ صفحه و لینک‌سازی تمرکز یافته روی بازار هدف مشهد**، عدم تضمین ورود موتورهای Linux پریزما به خروجی standalone، نبود redirect یکتای دامنه، نبود هدر X-Robots-Tag در API، تأیید Search Console فقط از دیتابیس، و Sitemap بدون lastModified واقعی برای صفحات شهر.

## ۲) مشکلات شناسایی‌شده
1. عدم پوشش کلمات کلیدی محلی «خرید ویلا در مشهد / باغ‌ویلا مشهد / جاده سنتو» در لندینگ‌ها (فقط لندینگ‌های عمومی و «ویلا شمال» وجود داشت).
2. Footer و صفحه اصلی هیچ لینکی به صفحات جغرافیایی نمی‌دادند.
3. صفحه شهر به مناطق واقعی (Region) با آگهی فعال لینک نمی‌داد — رابطه واقعی شهر↔منطقه استفاده نشده بود.
4. Sitemap برای صفحات شهر lastmod نداشت.
5. non-www بدون redirect دائمی به www (ریسک محتوای تکراری دامنه).
6. مسیرهای API بدون X-Robots-Tag (فقط robots.txt).
7. کد تأیید Google فقط از تنظیمات دیتابیس — در deploy بدون دسترسی پنل نمی‌شد تنظیم کرد.
8. خروجی standalone روی build ویندوز، فقط موتور native ویندوز را وارد package می‌کرد (بدون outputFileTracingIncludes) — ریسک خطای Prisma روی هاست Linux.
9. خطاهای ESLint روی فایل‌های CJS جدید (production-bootstrap.cjs، server-next.js) — lint کل پروژه قرمز بود.
10. URL ریشه در Sitemap با trailing slash و در canonical بدون آن — ناهماهنگی ظریف canonical.

## ۳) تغییرات انجام‌شده
- **لندینگ محلی مشهد** `/l/buy-villa-mashhad` با فیلتر شهر جدید در سیستم لندینگ (type جدید `cities`)، محتوای واقعی و بدون عدد ساختگی، FAQ صادقانه (بدون ادعای قیمت میانگین بدون منبع)، لینک‌های مرتبط به شهر و مناطق اولویت‌دار.
- **لینک‌سازی داخلی:** ستون «مناطق پرتقاضا» در Footer (مشت، سنتو، چهارفصل، رضویه، شاهنامه، شاندیز + لندینگ خرید ویلا مشهد)؛ بخش «محدوده‌های فعال املاک {شهر}» در صفحه شهر بر پایه Regionهای VERIFIED با آگهی واقعی همان شهر و تعداد واقعی.
- **Technical SEO:** redirect دائمی non-www→www در next.config.ts؛ هدر `X-Robots-Tag: noindex, nofollow` روی `/api/*`؛ هم‌خوانی URL ریشه Sitemap با canonical؛ lastModified واقعی صفحات شهر (بیشینه updatedAt آگهی‌های منتشرشده شهر)؛ متغیر محیطی `GOOGLE_SITE_VERIFICATION` برای Search Console (اولویت با تنظیم پنل).
- **Deployment (zero-install):** `start.cjs` (فایل شروع cPanel با خواندن .env و مسیر مطلق دیتابیس)، `scripts/package-deploy.mjs` + اسکریپت‌های `npm run package` و `npm run deploy`، `serverExternalPackages` + `outputFileTracingIncludes` تا همه موتورهای `binaryTargets` (شامل ۶ موتور Linux: debian/rhel با OpenSSL 1.0/1.1/3.0) وارد standalone شوند، `.cpanel.yml` بدون build، `!.env.example` در .gitignore، راهنمای کامل `docs/deploy-standalone.md`.
- **کیفیت کد:** پوشش ESLint برای فایل‌های CJS (`**/*.cjs`، `server-next.js`) — lint کل پروژه سبز شد.

## ۴) فایل‌های ایجادشده
`start.cjs` · `scripts/package-deploy.mjs` · `scripts/test-seo.mjs` · `docs/deploy-standalone.md` · `SEOREPORT.md` (این فایل)

## ۵) فایل‌های اصلاح‌شده
`next.config.ts` · `package.json` · `eslint.config.mjs` · `.gitignore` · `.env.example` · `src/lib/landings.ts` · `src/server/seoIndexability.ts` · `src/app/l/[slug]/page.tsx` · `src/app/city/[slug]/page.tsx` · `src/app/layout.tsx` · `src/app/sitemap.ts` · `src/components/site/Footer.tsx` · `docs/seo.md`

## ۶) Sitemap
پویا از دیتابیس (فقط URLهای canonical واجد شرایط)؛ اکنون با lastModified واقعی صفحات شهر؛ URL ریشه بدون trailing slash و هم‌سان با canonical؛ آدرس نهایی `https://www.vilasento.ir/sitemap.xml`. خروجی فعلی شامل: ریشه، /articles، لندینگ‌ها (خرید ویلا مشهد در صدر)، /city/mashhad، /region/santoo-road، /region/chahar-fasl، همه آگهی‌های منتشرشده، بخش /stay. تعداد کل به‌طور خودکار با رشد آگهی‌ها زیاد می‌شود.

## ۷) Robots
استاندارد: `Disallow: /api/` + `Allow: /api/files/`، معرفی Sitemap مطلق، بدون مسدودسازی /_next و منابع render.

## ۸) Canonical
روی همه صفحات SSR با `metadataBase=https://www.vilasento.ir`؛ دامنه یکتا با redirect دائمی non-www→www؛ هم‌خوانی کامل Sitemap↔canonical (تست خودکار).

## ۹) Structured Data
JSON-LD سرور-رندر معتبر: RealEstateAgent (سازمان)، WebSite، BreadcrumbList (همه صفحات)، RealEstateListing (آگهی)، FAQPage (لندینگ‌ها)، Accommodation (استی‌ها). بدون Review/Rating جعلی؛ همه داده‌ها از آگهی واقعی. اعتبارسنجی: ساختار در تست خودکار بررسی می‌شود؛ Rich Result Test گوگل نیز قابل استفاده است.

## ۱۰) صفحات جغرافیایی
صفحات `/region/[slug]` و `/city/[slug]` با gating واقعی: مشهد (شهر) و سنتو و چهارفصل index، رضویه (۱ آگهی) و شاهنامه (بدون توضیح/آگهی) noindex تا داده واقعی کامل شود.

## ۱۱) هدف‌گذاری مشهد، جاده سنتو، رضویه، شاهنامه، چهارفصل
- مشهد: صفحه شهر + لندینگ `/l/buy-villa-mashhad` (۶ آگهی واقعی SALE)
- جاده سنتو: صفحه منطقه (مجموع شاخه‌ها ۶ آگهی) — پربارترین محور
- چهارفصل: صفحه منطقه (۴ آگهی)
- رضویه: صفحه منطقه موجود و لینک‌شده؛ تا رسیدن به ۳ آگهی noindex (بدون محتوای ساختگی)
- شاهنامه: صفحه موجود؛ نیاز به توضیح منطقه و آگهی واقعی دارد (توضیح ساختگی تولید نشد)
- ترتیب اولویت در Footer، لندینگ مشهد و لینک‌های مرتبط رعایت شده است.

## ۱۲) صفحات آگهی
عنوان و توضیح اختصاصی دینامیک (نوع معامله + متراژ + شهر/منطقه)، canonical با redirect به slug، OG با تصویر اصلی و alt، JSON-LD آگهی + breadcrumb، breadcrumb قابل مشاهده، لینک به دسته‌بندی و شهر/منطقه. آگهی غیرمنتشر = noindex؛ آگهی منقضی‌شده از Sitemap حذف؛ redirect انبوه به صفحه اصلی وجود ندارد.

## ۱۳) Performance
تغییرات سبک و بدون وابستگی جدید (فقط کوئری‌های اضافه سبک روی صفحه شهر و Sitemap). تصاویر WebP با sharp، SmartImage با width/height و lazy loading — از قبل موجود و دست‌نخورده.

## ۱۴) TypeScript و ESLint
`npm run typecheck` ✓ (خروجی: 0 خطا) · `npm run lint` ✓ (0 خطا — پس از اصلاح ignores فایل‌های CJS)

## ۱۵) Build
`npm run build` ✓ موفق (Next.js 16.4.6، webpack، همه روت‌ها) · `npm run package` ✓

## ۱۶) Standalone
`.next/standalone` کامل با ۶ موتور Linux پریزما + start.cjs + دیتابیس؛ تست شبیه‌سازی هاست: اجرای پکیج در پوشه تمیز با `node start.cjs` و بدون هیچ متغیر محیطی — ۵۴/۵۴ تست SEO سبز.

## ۱۷) Branch و Commits
شاخه `feature/comprehensive-seo-optimization` — کامییت‌ها به‌ترتیب:
1. `7103143` chore(base): sync latest project source (user upload)
2. `23ae669` chore(deploy): restore zero-install deployment chain
3. `a2047ee` feat(seo): add Mashhad local landing page
4. `9eeee95` feat(seo): Mashhad internal linking, GSC env, www redirect, sitemap lastModified
5. `27bbb65` test(seo): automated SEO validation script
6. `817e639` fix(seo): align sitemap root URL with rendered canonical
7. `e0e53df` docs(seo): Mashhad Local SEO strategy documentation

## ۱۸) Pull Request
دسترسی push به مخزن GitHub فراهم نبود (مخزن private/نیازمند احراز هویت) — سری پچ (`git am`) و zip تغییرات ارائه شده تا خودتان شاخه را بسازید و PR بزنید.

## ۱۹) دریافت تغییرات در Local
- روش ساده: محتوای `villasento-seo-changes.zip` را روی ریشه پروژه Extract کنید → `git checkout -b feature/comprehensive-seo-optimization` → `git add .` → کامیت.
- روش با حفظ کامییت‌ها: `git am *.patch` (فایل‌های داخل `villasento-seo-patches.zip`).

## ۲۰) دستور Build
```bash
npm ci && npm run deploy
# خروجی: .next/deploy/villasento-deploy-<BUILD_ID>.zip
```

## ۲۱) فایل‌هایی که به هاست منتقل می‌شوند
محتوای zip پکیج deploy: `start.cjs`، `server.js`، `.next/`، `node_modules/`، `public/`، `db/custom.db` (فقط اولین راه‌اندازی)، `.env` (تولید خودکار یا فایل خودتان)، `.env.example`، `tmp/`. سپس در cPanel → Setup Node.js App: Application startup file = `start.cjs` → Restart.

## ۲۲) مواردی که در Deploy نباید حذف/جایگزین شوند
`.env` هاست، `db/` هاست (دیتابیس واقعی)، `uploads/`، `tmp/`؛ فایل‌های private پیوست‌های پشتیبانی (`SUPPORT_UPLOAD_DIR`). دیتابیس production با `npm run deploy` هیچ تغییری نمی‌کند و `db push`/`migrate` در هیچ مرحله‌ای اجرا نشده است.

## پیاده‌سازی‌شده vs پیشنهاد برای مرحله بعد
**پیاده‌سازی شد:** همه موارد بندهای ۳ تا ۹ بالا + تست خودکار + مستندات.
**پیشنهاد مرحله بعد (نیازمند داده واقعی):** لندینگ «اجاره ویلا در مشهد» و «خرید زمین در جاده سنتو» پس از رسیدن آگهی‌های واقعی به حداقل ۳؛ افزودن توضیح واقعی منطقه شاهنامه از پنل مدیریت؛ توسعه مناطق شاندیز/طرقبه و شمال (کلاردشت، رامسر، چالوس، نوشهر)؛ اتصال Google Business Profile در صورت وجود آدرس/تلفن واقعی و تأییدشده؛ مقالات راهنمای خرید با نویسنده و تاریخ واقعی.
