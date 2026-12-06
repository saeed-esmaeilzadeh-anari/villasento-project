# راهنمای نصب و اجرای VilaSento AI SEO Autopilot

این راهنما مربوط به نسخه شاخه \`feat/ai-seo-autopilot\` است. این نسخه یک ممیزی فنی read-only را از Sitemap انجام می‌دهد، نتایج را در SQLite نگه می‌دارد و اجرای دستی و Cron امن دارد.

> اتصال Google Search Console، GA4 و PageSpeed در این نسخه هنوز پیاده‌سازی نشده است. هیچ عددی از این سرویس‌ها نمایش داده نمی‌شود. گزارش فعلی فقط حاصل خزش فنی سایت است.

## 1. قابلیت‌های اجرایی این نسخه

- اجرای دستی از پنل مدیر در بخش «دستیار هوشمند سئو».
- اجرای زمان‌بندی‌شده با Cron هاست از مسیر \`POST /api/internal/seo-autopilot/run\`.
- احراز هویت Cron با \`SEO_AUTOPILOT_CRON_SECRET\` و مقایسه ثابت‌زمان.
- دریافت آدرس‌ها از \`/sitemap.xml\` و Sitemap indexهای همان دامنه.
- عدم دنبال‌کردن Redirect، محدودیت تعداد URL، هم‌زمانی، timeout و اندازه پاسخ.
- ذخیره Run و Findings در SQLite با Prisma.
- قفل یکتای دیتابیس برای جلوگیری از چند اجرای هم‌زمان.
- کلید روزانه UTC برای جلوگیری از تکرار Cron در همان روز.
- بازیابی Runهای رهاشده پس از ۴۵ دقیقه با token قفل.
- امکان رد یک یافته از داشبورد.
- هیچ تغییری خودکار روی محتوای عمومی، Canonical، Robots، Sitemap، Redirect یا URL انجام نمی‌شود.

## 2. متغیرهای محیطی

در فایل محیطی خصوصی سرور (نه در GitHub) این مقدار را اضافه کنید:

\`\`\`dotenv
SEO_AUTOPILOT_CRON_SECRET="یک-رشته-تصادفی-حداقل-۳۲-کاراکتر"
NEXT_PUBLIC_SITE_URL="https://www.vilasento.ir"
DATABASE_URL="file:/home/ACCOUNT/villasento-project/db/custom.db"
\`\`\`

برای تولید کلید روی سیستم امن خودتان:

\`\`\`bash
openssl rand -hex 32
\`\`\`

کلید را در \`.env\` هاست قرار دهید. این مقدار نباید در مرورگر، فایل‌های عمومی، Git، اسکرین‌شات یا لاگ قرار بگیرد. API پنل فقط وضعیت «تنظیم شده/تنظیم نشده» را گزارش می‌کند و مقدار Secret را برنمی‌گرداند.

## 3. آماده‌سازی نسخه جدید

روی سیستم Build ویندوز/لینوکس:

\`\`\`bash
npm ci
npm run typecheck
npm run lint
npm run test:seo-autopilot-core
npm run test:seo-autopilot-crawler
npm run test:seo-autopilot-bootstrap
npm run test:seo-autopilot-service
npm run build
npm run package
\`\`\`

در CI نیز همین تست‌ها قبل از Build اجرا می‌شوند. Build شامل اجرای \`scripts/production-bootstrap.cjs\` است.

## 4. سازگاری دیتابیس و cPanel

نسخه جدید دو جدول افزایشی ایجاد می‌کند:

- \`SeoAuditRun\`: تاریخچه اجرا، وضعیت، قفل، شمارش صفحات و خطاها.
- \`SeoFinding\`: یافته‌های فنی، شواهد، اولویت و وضعیت بررسی.

Bootstrap قبل از افزودن این جدول‌ها از SQLite موجود بکاپ می‌گیرد و DDL را به‌صورت \`CREATE TABLE IF NOT EXISTS\` و \`CREATE INDEX IF NOT EXISTS\` اجرا می‌کند. در Bootstrap هیچ رکوردی از املاک، کاربران، تصاویر یا محتوای سایت حذف یا بازنویسی نمی‌شود.

روی هاست cPanel:
1. بسته کامل Standalone جدید را طبق روال مستند \`docs/deploy-standalone.md\` جایگزین فایل‌های اجرایی قبلی کنید.
2. فایل \`.env\`، دیتابیس واقعی \`db/custom.db\`، پوشه \`uploads/\` و فایل‌های پشتیبانی خصوصی هاست را حفظ کنید.
3. برنامه Node.js را Restart کنید.
4. لاگ شروع برنامه را برای پیام \`[VILASENTO_DB_BOOTSTRAP] AI SEO Autopilot tables are ready\` بررسی کنید.

روی دیتابیس Production دستور \`prisma db push\` یا \`prisma migrate\` اجرا نکنید. Bootstrap داخل زنجیره فعلی برنامه این کار افزایشی را انجام می‌دهد.

## 5. اجرای دستی از پنل

1. با حساب \`ADMIN\` یا \`SUPER_ADMIN\` وارد داشبورد شوید.
2. از منوی پنل مدیریت، «دستیار هوشمند سئو» را باز کنید.
3. تعداد URL هر اجرا را تنظیم و ذخیره کنید (۱۰ تا ۵۰۰).
4. دستیار را فعال کنید.
5. روی «اجرای تحلیل دستی» بزنید.
6. بخش یافته‌های فنی و تاریخچه اجراها را بررسی کنید.

حساب \`AGENT\` به این بخش دسترسی ندارد. کنترل مجوز صرفاً در UI نیست؛ API نیز نقش مدیر را بررسی می‌کند.

## 6. تنظیم Cron روزانه در cPanel

### فایل پیکربندی خصوصی Cron

فایلی بیرون از Document Root بسازید، برای نمونه:

\`/home/ACCOUNT/.seo-autopilot-cron.env\`

محتوا:

\`\`\`dotenv
SEO_AUTOPILOT_BASE_URL=https://www.vilasento.ir
SEO_AUTOPILOT_CRON_SECRET=همان-کلید-خصوصی-تنظیم‌شده-در-.env-برنامه
\`\`\`

دسترسی فایل را فقط برای کاربر هاست محدود کنید:

\`\`\`bash
chmod 600 /home/ACCOUNT/.seo-autopilot-cron.env
\`\`\`

### فرمان Cron

در cPanel → Advanced → Cron Jobs یک Cron روزانه بسازید. نمونه زیر مسیر Node را با مسیر واقعی نمایش‌داده‌شده در Setup Node.js App خود جایگزین کنید:

\`\`\`bash
cd /home/ACCOUNT/villasento-project && /home/ACCOUNT/nodevenv/villasento-project/22/bin/node scripts/run-seo-autopilot.mjs --env-file=/home/ACCOUNT/.seo-autopilot-cron.env >> /home/ACCOUNT/logs/seo-autopilot.log 2>&1
\`\`\`

زمان‌بندی پیشنهادی: روزانه ساعت 03:15 طبق timezone تنظیم‌شده در cPanel. برای Cron از یک Node timer داخل \`instrumentation.ts\` استفاده نکنید؛ Cron هاست پس از restart برنامه نیز اجرا خواهد شد.

اسکریپت Cron فقط درخواست احراز هویت‌شده به API سایت می‌فرستد؛ منطق تحلیل همچنان در همان Node application اجرا می‌شود.

## 7. اجرای دستی از CLI یا Scheduler خارجی

وقتی سرور بالا است و کلید در محیط قرار دارد:

\`\`\`bash
SEO_AUTOPILOT_BASE_URL=https://www.vilasento.ir SEO_AUTOPILOT_CRON_SECRET="..." npm run seo:run
\`\`\`

یا با فایل محیطی:

\`\`\`bash
npm run seo:run -- --env-file=/secure/path/.seo-autopilot-cron.env
\`\`\`

در صورت نبود Cron در cPanel، یک Scheduler خارجی می‌تواند روزانه همین درخواست را به آدرس زیر ارسال کند:

\`POST https://www.vilasento.ir/api/internal/seo-autopilot/run\`

هدر اجباری:

\`Authorization: Bearer <SEO_AUTOPILOT_CRON_SECRET>\`

## 8. رفتار تکرار و خطا

- کلید Cron به صورت \`daily:YYYY-MM-DD\` بر اساس UTC ساخته می‌شود.
- اگر اجرای روزانه همان روز کامل شده باشد، درخواست بعدی بدون خزش مجدد پاسخ \`ALREADY_COMPLETED\` می‌گیرد.
- اگر اجرای دیگری در حال انجام باشد، درخواست موازی با \`ANOTHER_RUN_IS_ACTIVE\` پاسخ داده می‌شود.
- اگر اجرای قبلی بیش از ۴۵ دقیقه قفل را نگه دارد، اجرای بعدی می‌تواند قفل منقضی را با Compare-and-Swap آزاد و Run را بازیابی کند.
- خطاهای صفحات منفرد در گزارش Run ثبت می‌شوند؛ خطای کل فرایند Run را FAILED می‌کند.
- با تنظیمات پیش‌فرض حداکثر ۱۰۰ URL و هم‌زمانی ۳ درخواست بررسی می‌شود؛ حد URL از پنل قابل تنظیم است.

## 9. تست سلامت بعد از استقرار

1. از پنل یک اجرای دستی انجام دهید.
2. تعداد صفحات بررسی‌شده و یافته‌ها را بررسی کنید.
3. از Cron یک بار درخواست بفرستید.
4. همان درخواست Cron را دوباره در همان روز اجرا کنید؛ باید بدون خزش جدید به‌عنوان تکراری شناخته شود.
5. لاگ Cron و لاگ برنامه را بررسی کنید.

نمونه پاسخ CLI فقط خلاصه Run را نشان می‌دهد و Secret را چاپ نمی‌کند.

## 10. محدودیت‌های این نسخه

- منبع یافته‌ها فعلاً Sitemap و HTML/HTTP صفحات هم‌دامنه است.
- گزارش ۰ تا ۱۰۰ فقط اولویت داخلی کارهاست و رتبه یا امتیاز Google نیست.
- اتصال GSC، GA4، PageSpeed، بررسی Index Coverage و تحلیل روند Search Analytics در فاز بعدی قرار دارند.
- وضعیت «رفع‌شده» تنها پس از تعریف پوشش کامل Crawl و قواعد Reconciliation اضافه می‌شود؛ در این نسخه یافته‌ها به‌صورت خودکار پاک یا بسته نمی‌شوند.
- رد یک یافته فقط آن را از فهرست موارد باز خارج می‌کند و صفحه عمومی را تغییر نمی‌دهد.
