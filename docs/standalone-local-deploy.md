# انتشار محلی VillaSento روی cPanel

هدف این روش آن است که نصب وابستگی‌ها، تولید Prisma Client و ساخت Next.js روی ویندوز انجام شود. روی هاست فقط فایل آماده Standalone بارگذاری و برنامه از پنل cPanel Restart می‌شود.

## Build روی ویندوز

از ریشه پروژه در PowerShell اجرا کنید:

```powershell
npm ci
npm run build
```

Build به‌صورت خودکار:
- Prisma Client را دقیقاً با نسخه 6.19.3 تولید می‌کند.
- موتورهای Linux مورد نیاز cPanel را همراه Client آماده و وجودشان را بررسی می‌کند.
- Next.js را در حالت Standalone می‌سازد.
- فایل‌های Prisma Client و موتورهای Linux را صریحاً داخل Standalone کپی می‌کند.
- server.js را با Bootstrap شروع برنامه جایگزین می‌کند.
- وجود فایل‌های لازم برای انتشار را بررسی می‌کند.

اگر مرحله prisma generate به‌دلیل DNS/Proxy نتوانست engineهای Linux را دریافت کند، Build ناقص است و نباید آپلود شود. در این حالت از GitHub Actions استفاده کنید: وارد Actions → Build and type validation شوید، Run workflow را روی شاخه انتشار اجرا کنید و پس از موفقیت، آرتیفکت villasento-standalone-linux را دانلود کنید. این ZIP شامل همه محتویات .next/standalone است و روی Build موفق شاخه‌های PR و fix نیز تولید می‌شود.

## آپلود به cPanel

1. در cPanel، Node.js App را Stop کنید.
2. وارد پوشه ریشه همان برنامه شوید.
3. فایل ZIP آرتیفکت را در ریشه برنامه Upload و Extract کنید. اگر Build را محلی انجام داده‌اید، محتویات داخل پوشه .next/standalone را در ریشه برنامه آپلود کنید؛ خود پوشه را به‌صورت زیرپوشه‌ای به نام .next/standalone ایجاد نکنید.
4. فایل‌های Standalone را جایگزین کنید، اما این موارد Production را نگه دارید و overwrite/delete نکنید:
   - .env
   - db/ (به‌خصوص db/custom.db)
   - uploads/
   - tmp/
5. برنامه Node.js را از پنل cPanel Restart کنید.

فایل Standalone عمداً دیتابیس و فایل .env لوکال را داخل خود ندارد؛ بنابراین دیتابیس و Secretهای هاست با فایل‌های ویندوز جایگزین نمی‌شوند. فایل ZIP از GitHub Actions شامل محتوای Linux x64 آماده اجراست.

## کارهایی که روی هاست لازم نیست

این موارد را روی هاست اجرا نکنید:
- npm ci
- npm install
- npx prisma generate
- npx prisma db push
- node scripts/seed-support.mjs
- npm run build

هنگام Restart، server.js به‌صورت خودکار مسیر SQLite را بررسی می‌کند، در صورت نیاز بکاپ می‌گیرد و فقط اصلاحات افزایشی Schema پشتیبانی را اعمال می‌کند. سپس Next.js شروع به پاسخ‌گویی می‌کند.

## اگر برنامه شروع نشد

از cPanel فقط لاگ برنامه را بخوانید. Bootstrap در موارد زیر عمداً برنامه را پیش از پذیرش درخواست متوقف می‌کند:
- فایل معرفی‌شده در DATABASE_URL پیدا نشود یا خالی باشد؛
- دسترسی دیتابیس یا فضای کافی برای بکاپ وجود نداشته باشد؛
- جدول‌های پایه User یا Faq موجود نباشند؛
- Prisma Client یا موتور Linux داخل Standalone ناقص باشد.

در چنین حالتی هیچ دستور Prisma روی هاست اجرا نکنید. ابتدا خطای دقیق startup log را رفع کنید.
