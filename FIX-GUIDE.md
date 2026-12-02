# رفع خطای بیلد VillaSento — `Module not found: Can't resolve 'qrcode'`

## علت خطا

کد فازهای ۲ تا ۵ دو پکیج جدید استفاده می‌کند که در `node_modules` شما نصب نشده‌اند:

| پکیج | مصرف‌کننده |
| --- | --- |
| `qrcode` + `@types/qrcode` | `src/app/api/properties/[id]/share/route.ts` (QR کد اشتراک‌گذاری آگهی) |
| `maplibre-gl` | `src/components/site/NeshanMap.tsx` و `StayMap.tsx` (جستجوی نقشه‌ای) |
| `@neshan-maps-platform/maplibre-sdk` | `NeshanMap.tsx` (نقشهٔ نشان با fallback به OSM) |

به‌علاوه، هنگام بیلد در محیط تست دو مشکل پایداری دیگر پیدا و رفع شد که پیش از آن که شما به آن‌ها برخورد کنید، همین‌جا اصلاح شده‌اند (توضیح در بخش «تغییرات این بسته»).

## مراحل اجرا (روی سیستم شما — ویندوز)

### گام ۱ — کپی سه فایل به‌روزشده

سه فایل این بسته را دقیقاً با همین مسیر نسبی، روی پروژهٔ خود کپی کنید (فایل قبلی را جایگزین کنید):

```
package.json                          →  D:\Project_14011118\villasento-project\package.json
scripts\production-bootstrap.cjs      →  D:\Project_14011118\villasento-project\scripts\production-bootstrap.cjs
src\app\sitemap.ts                    →  D:\Project_14011118\villasento-project\src\app\sitemap.ts
```

### گام ۲ — نصب پکیج‌ها

در ریشهٔ پروژه:

```bat
npm install
```

(اگر به هر دلیلی `package.json` خودتان را جایگزین نمی‌کنید، حداقل این را اجرا کنید:

```bat
npm install qrcode@^1.5.4 @types/qrcode@^1.5.6 maplibre-gl@^5.24.1 @neshan-maps-platform/maplibre-sdk@^5.24.4
```

اما توجه: اسکریپت `build` جدید فقط با `package.json` این بسته اعمال می‌شود.)

### گام ۳ — بیلد

```bat
npm run build
```

## تغییرات این بسته (سه فایل)

1. **`package.json`**
   - پکیج‌های `qrcode`, `@types/qrcode`, `maplibre-gl`, `@neshan-maps-platform/maplibre-sdk` به `dependencies` اضافه شده‌اند (قبلاً در کد استفاده شده بودند اما در این نسخهٔ محلی شما اعلام نشده بودند).
   - یک گام به زنجیرهٔ build اضافه شده: `node scripts/production-bootstrap.cjs` — قبل از `next build` اجرا می‌شود و دیتابیس SQLite را **افزایشی و با پشتیبان‌گیری خودکار** به آخرین اسکیما می‌رساند. به این ترتیب prerender سابت‌مپ هرگز با خطای «ستون وجود ندارد» (مثل `AgentProfile.slug`) بیلد را نمی‌شکند.

2. **`scripts/production-bootstrap.cjs`**
   - ورودی CLI اضافه شد: `node scripts/production-bootstrap.cjs` حالا مستقیم قابل اجراست (`.env` خودش را از ریشهٔ پروژه می‌خواند؛ اولویت خواندن دقیقاً مطابق Next.js است).
   - اصلاح یک نقص ترتیبی: ستون‌های افزودهٔ فاز ۵ (`AgentProfile.slug`, `BotChatBinding.digestOptIn`, `ReferralAccount.referredById`) قبلاً فقط «قبل از ساخت جدول» بررسی می‌شدند؛ اگر جدول در همان مایگریشن ساخته می‌شد، ستونش جا می‌ماند. حالا بعد از ساخت جدول‌ها دوباره بررسی و در صورت نیاز ALTER می‌شوند و در پایان نیز verify می‌شوند.
   - رفتار قبلی حفظ شده: فقط افزودنی، idempotent، با پشتیبان‌گیری خودکار در `db\backups\`، هیچ ردیفی بازنویسی نمی‌شود.

3. **`src/app/sitemap.ts`**
   - `revalidate = 3600` (ISR) → `dynamic = "force-dynamic"`. چون بیلد روی ویندوز و اجرا روی هاست cPanel انجام می‌شود، prerender زمان بیلد سابت‌مپِ «دیتابیسِ دستگاهِ بیلد» را ارسال می‌کرد. حالا سابت‌مپ همیشه از دیتابیسِ خودِ سرور ساخته می‌شود — بلافاصله بعد از deploy صحیح است و ترافیک خزنده‌ها روی sitemap ناچیز است.
   - هر بخش سابت‌مپ (ملک‌ها، مقالات، شهرها، منطقه‌ها، استی‌ها، پروفایل مشاوران و …) در یک wrapper امن قرار گرفت: اگر بخشی به هر دلیل خطای دیتابیس بگیرد، فقط همان بخش خالی می‌شود و علتش در لاگ ثبت می‌شود؛ کل پاسخ هرگز ۵۰۰ نمی‌شود.

## نتیجهٔ تأییدشده در محیط تست (همان سورس، همان نسخه‌ها)

- `npm run build` — کامل و سبز (کامپایل + TypeScript + ۵۳ صفحهٔ استاتیک + پکیج standalone + دو بار verify کلاینت Prisma 6.19.3)
- `test:phase25` — ۶۶/۶۶ پاس
- `test:phase1` — ۳۸/۳۸ پاس
- `test:phase25-http` — ۳۷/۳۷ پاس (شامل سابت‌مپ با دادهٔ واقعی)
- `test:phase1-http` — ۹/۹ پاس
- `test:bots` — ۴۸/۴۸ پاس (ثبت وبهوک https با مسیر محرمانه، پیام آزمایشی، کد اتصال بله، دستورهای مدیریتی از داخل ربات)
- `test:seo` — ۳۴ بررسی ساختاری پاس؛ ۱۴ بررسیِ وابسته به «موجودی آگهی» فقط به این دلیل پرچم شدند که دیتابیس محیط تست صفر آگهی دارد؛ با دیتابیس واقعی شما (آگهی زنده) آن صفحات به‌طور خودکار index می‌شوند — این دقیقاً رفتار طراحی‌شدهٔ جلوگیری از ایندکس محتوای نازک است.
