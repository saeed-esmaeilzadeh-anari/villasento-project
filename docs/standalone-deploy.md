# انتشار بدون نصب روی هاست — بسته Standalone آماده ویلاسنتو

این راهنما جایگزین کامل «build و نصب روی هاست» است. با این روش روی هاست **هیچ چیزی نصب نمی‌شود** (نه `npm ci`، نه Prisma، نه هیچ دستور دیگری) و **هیچ کدی روی هاست اجرا نمی‌شود**. فقط: آپلود zip ← Extract ← تنظیم `.env` ← Restart.

بسته شامل همه‌چیز است:

- اجرایی کامل Next.js standalone (`server.js` + کل `node_modules` لازم)
- Prisma Client تولیدشده + موتورهای کوئری برای هر سه توزیع رایج cPanel:
  - `debian-openssl-3.0.x` → Ubuntu 22+ / Debian 12 / AlmaLinux 9 / CloudLinux 9
  - `debian-openssl-1.1.x` → Ubuntu 20 / Debian 11 / AlmaLinux 8 / CloudLinux 8
  - `debian-openssl-1.0.x` → CentOS 7 و هاست‌های قدیمی‌تر
- باینری‌های لینوکسی Sharp (پردازش تصویر)
- `prisma/schema.generated.sql` + اسکریپت همگام‌سازی دیتابیس در استارت‌آپ (جایگزین `db push` روی هاست)
- اسکریپت‌های کمکی: `scripts/seed-support.mjs`، `scripts/bootstrap-admin.mjs`، `scripts/runtime-db-sync.mjs`
- الگوی `.env.example` و همین راهنما با نام `DEPLOY.md`

## ۱) ساخت بسته

### روش الف — روی سیستم خودتان (ویندوز/مک/لینوکس)

```bash
npm ci
npm run build:bundle
```

خروجی: `dist/villasento-deploy-<BUILD_ID>.zip`

نکته ویندوز: `prisma generate` با هدف‌های لینوکسی، موتورهای لینوکسی را هم دانلود می‌کند؛ بنابراین بسته‌ی ساخته‌شده در ویندوز مستقیماً روی هاست لینوکسی اجرا می‌شود.

### روش ب — با GitHub Actions (بدون build محلی)

1. در گیت‌هاب به تب **Actions** بروید.
2. Workflow **«Build standalone deployment bundle»** را باز کنید.
3. دکمه **Run workflow** را بزنید.
4. پس از پایان اجرا، از همان اجرا آرتیفکت **villasento-deploy-bundle** را دانلود کنید.

## ۲) پیش از آپلود — بکاپ

در cPanel:

1. از **File Manager** یک کپی از فایل دیتابیس (مسیر `DATABASE_URL` در `.env`، مثلا `db/custom.db`) بگیرید.
2. از پوشه `uploads/` هم بکاپ بگیرید (بسته این پوشه را بازنویسی نمی‌کند، ولی بکاپ ارزان است).

بسته شامل `db/` و `uploads/` و `.env` موجود **نمی‌شود**؛ این‌ها مالک داده‌ی Production هستند و Extract دست نمی‌زند. (فقط اگر `.env` وجود نداشته باشد، از `.env.example` پر می‌شود.)

## ۳) آپلود و راه‌اندازی روی هاست (cPanel)

1. در cPanel → **File Manager** وارد **Application Root** برنامه Node.js شوید (مثلا `/home/vilasen1/villasento-project`).
2. فایل zip بسته را آپلود کنید.
3. روی zip راست‌کلیک → **Extract** — همان‌جا در ریشه برنامه. فایل‌های جدید جایگزین نسخه قبل می‌شوند (`server.js`، `.next/`، `node_modules/`، `public/`، `prisma/`، `scripts/`، `DEPLOY.md`، `.prebuilt-bundle`).
4. مطمئن شوید `.env` در ریشه برنامه وجود دارد و `DATABASE_URL` به دیتابیس واقعی Production اشاره می‌کند و `AUTH_SECRET` همان مقدار قبلی است. اگر `.env` ندارید، از `.env.example` کپی بسازید و مقدارها را تنظیم کنید:

```env
DATABASE_URL="file:/home/vilasen1/villasento-project/db/custom.db"
AUTH_SECRET="<همان مقدار قبلی — openssl rand -hex 32>"
SESSION_COOKIE_NAME="villasento_session"
NEXT_PUBLIC_SITE_URL="https://www.vilasento.ir"
```

5. در cPanel → **Setup Node.js App** دکمه **Restart** را بزنید. (یا فایل `tmp/restart.txt` را بسازید/دست بزنید.)

تمام. سیستم در استارت‌آپ خودش ساختار دیتابیس را بررسی و **به‌صورت فقط-افزودنی** همگام می‌کند (جدول‌ها و ستون‌های جدید مثل جدول‌های پشتیبانی آنلاین، خودکار ساخته می‌شوند؛ هیچ داده‌ای حذف یا تغییر نمی‌کند و پیش از هر تغییر، از فایل دیتابیس در `db/backup-before-runtime-sync-...` بکاپ می‌گیرد).

## ۴) بررسی سلامت پس از انتشار

1. سایت را باز کنید — صفحه اصلی باید کامل بالا بیاید.
2. با حساب مدیر/کارشناس وارد شوید و پنل مدیریت → **پشتیبانی آنلاین** را باز کنید؛ کارت سلامت باید «دیتابیس پشتیبانی آماده است» را نشان دهد.
3. `GET /api/support/presence` باید JSON شامل `agents` برگرداند.
4. لاگ‌های استارت‌آپ: اگر خط `[VILASENTO_DB_SYNC]` دیدید، متن آن مشکل را دقیق می‌گوید.

### نصب محتوای اولیه (اختیاری — بار اول یا سایت تازه)

در ترمینال cPanel، داخل Application Root و **بدون نصب هیچ چیز**:

```bash
node scripts/seed-support.mjs          # محتوای FAQ و راهنما (تکرارپذیر، چیزی حذف نمی‌کند)
node scripts/bootstrap-admin.mjs       # ساخت/ترمیم حساب SUPER_ADMIN (INITIAL_ADMIN_PASSWORD لازم دارد)
```

## ۵) سؤالات متداول و رفع اشکال

**«آیا روی هاست Node.js لازم است؟»** بله؛ فقط خود Node.js (در cPanel از Setup Node.js App انتخاب می‌شود؛ نسخه ۱۸.۱۸ به بالا — پیشنهادی ۲۰ یا ۲۲). چیز دیگری لازم نیست.

**«کدام موتور Prisma برای هاست من استفاده می‌شود؟»** هر سه موتور داخل بسته است و Prisma در زمان اجرا موتور متناسب با سیستم‌عامل/OpenSSL هاست را انتخاب می‌کند؛ نیازی به تشخیص دستی نیست.

**«خطای `[VILASENTO_DB_SYNC] ... Manual attention required`»** یعنی یک تغییر اسکیما نیاز به ALTER دارد که SQLite به‌صورت آنلاین اجازه نمی‌دهد (مثلا ستون UNIQUE/PK جدید). راه امن: روی سیستم خودتان `npm run db:push` را با `DATABASE_URL` یک کپی از دیتابیس Production اجرا کنید و فایل اصلاح‌شده را جایگزین کنید.

**«سایت بعد از Restart بالا نیامد»** — ترتیب بررسی: (۱) `.env` موجود و `DATABASE_URL` درست؟ (۲) در cPanel نسخه Node درست انتخاب شده؟ (۳) لاگ خطای برنامه در cPanel. (۴) اگر لازم شد `VILASENTO_DB_SYNC=off` را به `.env` اضافه کنید تا همگام‌سازی خودکار غیرفعال شود و مشکل را جدا بررسی کنید.

**«چرا دیگر `npm run build` روی هاست اجرا نمی‌شود؟»** نیازی نیست — `.cpanel.yml` اگر نشانگر `.prebuilt-bundle` را ببیند فقط Restart می‌کند؛ مسیر قدیمی (build روی هاست) هم هنوز کار می‌کند اگر بسته‌ی آماده آپلود نشده باشد.

**«دیتابیس قبلی من به‌هم می‌ریزد؟»** خیر. همگام‌سازی فقط-افزودنی است: فقط جدول/ستون/ایندکس جدید می‌سازد؛ هیچ DROP/UPDATE/DELETE اجرا نمی‌شود و قبل از اولین تغییر، بکاپ فایل دیتابیس گرفته می‌شود.
