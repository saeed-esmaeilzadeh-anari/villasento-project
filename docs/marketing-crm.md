# بازاریابی و جذب سرنخ رضایت‌محور (Smart Lead CRM)

ماژول خط تولید سرنخ و اتوماسیون بازاریابی ویلاسنتو — **کاملاً افزایشی (additive)**، بدون تغییر در مدل‌ها، سرویس‌ها یا صفحات موجود.

## معماری

```
src/lib/marketing/          قراردادهای اشتراکی خالص (بدون وابستگی)
  constants.ts              وضعیت‌ها، منابع، کانال‌ها، دسته‌های پژوهش دیوار، کلیدهای تنظیمات
  phone.ts                  اعتبارسنجی/نرمال‌سازی/ماسک شماره موبایل ایران (+989XXXXXXXXX)
  render.ts                 رندر قالب با پلیس‌هولدرهای مجاز + توکن لغو اشتراک
  config.ts                 تنظیمات اتوماسیون (SystemSetting) + ساعات سکوت تهران

src/server/marketing/       لایه سرویس سمت سرور
  consent.ts                دفتر رضایت append-only + لیست انسداد سراسری
  leads.ts                  CRM سرنخ: جستجو/CRUD/CSV/خروجی + اشتراک عمومی
  templates.ts              قالب‌های پیام + seeding قالب پیش‌فرض
  campaigns.ts              چرخه کمپین: پیش‌نمایش گیرندگان، صف، تأیید، توقف، گزارش
  providers.ts              انتزاع ارائه‌دهنده (SMS/Telegram/Bale/WhatsApp) با «صداقت ارسال»
  queue.ts                  پردازنده صف: رضایت مجدد قبل از ارسال، بک‌آف نمایی، سهمیه
  opportunities.ts          پایش فرصت دیوار — فقط بررسی انسانی، بدون برداشت شماره
  analytics.ts              تجمیع واقعی دیتابیس برای داشبورد
  scheduler.ts              تیک پس‌زمینه (ثبت‌شده در instrumentation.ts)

src/server/services/marketing.ts   نما با کنترل نقش (ADMIN / SUPER_ADMIN)
src/app/api/admin/marketing/       API اختصاصی مدیر (view/action dispatch) + خروجی CSV
src/app/api/marketing/subscribe    نقطه ورود عمومی رضایت‌دار (تنها درِ عمومی CRM)
src/app/api/marketing/unsubscribe  لغو اشتراک عمومی با توکن امضاشده
src/app/dashboard/marketing/       داشبورد ۱۰ زیربخشی /dashboard/marketing
src/views/marketing/               کامپوننت‌های RTL داشبورد
scripts/test-marketing.mjs         ۱۳۵ چک رگرسیون (npm run test:marketing)
```

## قراردادهای امنیتی (هرگز نقض نمی‌شوند)

1. **بدون رضایت، ارسال ممنوع** — سرنخ فقط با رکورد رضایت مستند (منبع + نسخه متن + مدرک) وارد مخاطبان کمپین می‌شود. شماره تلفن عمومی در آگهی، رضایت نیست.
2. **کنترل دولایه انسداد** — لیست انسداد سراسری هم هنگام تعیین گیرندگان کمپین و هم بلافاصله قبل از هر ارسال کنترل می‌شود؛ لغو اشتراک فوری است.
3. **ایدمپوتنسی ساختاری** — `dedupeKey` یونیک روی `CampaignRecipient` و `OutboundMessage`؛ هر جفت (کمپین، سرنخ) حداکثر یک پیام، در همه تلاش‌ها و اجراهای موازی.
4. **صداقت وضعیت ارسال** — «در صف» هیچ‌گاه «تحویل‌شده» شمرده نمی‌شود؛ تحویل فقط از رویداد ارائه‌دهنده ثبت می‌شود. ارائه‌دهنده تنظیم‌نشده → `SKIPPED/PROVIDER_UNCONFIGURED` (هیچ‌وقت «ارسال‌شده» جعل نمی‌شود).
5. **ساعات سکوت تهران** — بین ساعات قابل‌تنظیم (پیش‌فرض ۲۱ تا ۹) هیچ ارسالی انجام نمی‌شود.
6. **سقف فراوانی** — پیش‌فرض ۱ پیام در روز برای هر سرنخ (قابل تنظیم ۱ تا ۱۰).
7. **دو کلید مستقل برای ارسال واقعی** — تأیید صریح مدیر ارشد روی خود کمپین (`approvedById`) + کلید سراسری `realSendEnabled` (فقط مدیر ارشد). تا روشن شدن هر دو، ارسال‌ها فقط شبیه‌سازی DEMO هستند.
8. **ضد برداشت شماره** — مدل `LeadOpportunity` ستون شماره تلفن ندارد؛ `metaJson` فیلدشهرت-محور است و مقدار شبیه شماره را حذف می‌کند؛ فقط URL رسمی `https://divar.ir/v/…` پذیرفته می‌شود. کشیدن صفحه/دور زدن CAPTCHA وجود ندارد.
9. **حریم خصوصی در UI** — شماره‌ها همیشه ماسک‌شده؛ خروجی کامل فقط مدیر ارشد + رد در لاگ ممیزی.

## متغیرهای محیطی

| متغیر | نقش |
| --- | --- |
| `MARKETING_UNSUBSCRIBE_SECRET` | امضای لینک لغو اشتراک (تغییرش لینک‌های ارسال‌شده را می‌شکند) |
| `NEXT_PUBLIC_SITE_URL` | مبنا برای ساخت لینک لغو اشتراک |
| `KAVENEGAR_API_KEY` + `KAVENEGAR_SENDER` | پیامک واقعی (REST رسمی کاوه‌نگار) |
| `WHATSAPP_CLOUD_TOKEN` + `WHATSAPP_CLOUD_PHONE_ID` | واتساپ Cloud API رسمی متا |
| `MARKETING_DIVAR_AUTHORIZED=1` | فقط با توافق API مجاز؛ در غیر این صورت فقط ثبت دستی لینک |
| `MARKETING_QUEUE_ALLOW_DEV=1` | اجرای پردازنده صف در محیط غیر production |
| `MARKETING_QUEUE_DISABLED=1` | خاموش کردن کامل تیک پس‌زمینه |

کانال‌های TELEGRAM/BALE از زیرساخت ربات موجود (`BotProviderConfig`) استفاده می‌کنند و فقط به چت‌های متصل‌شده می‌رسند.

## چرخه کمپین

ایجاد (DRAFT) → تعیین گیرندگان واجد (`resolveRecipients`) → پیش‌نمایش با دلایل استثنا → ساخت صف (`buildQueue`) → **تأیید صریح مدیر ارشد** (RUNNING/SCHEDULED) → پردازش صف با سهمیه/ساعات سکوت/بک‌آف → تکمیل خودکار. توقف/ادامه/لغو در هر مرحله؛ لغو، پیام‌های در انتظار را لغو می‌کند و تاریخ ارسال را دست نمی‌زند.

## وضعیت‌های سرنخ (۱۱)

`NEW`، `PENDING_REVIEW`، `CONSENT_REQUIRED`، `QUALIFIED`، `CONTACT_APPROVED`، `MESSAGE_QUEUED`، `MESSAGE_SENT`، `RESPONDED`، `CONVERTED`، `UNSUBSCRIBED`، `BLOCKED`

## مهاجرت دیتابیس

مدل‌های جدید: `MarketingLead`، `MarketingConsent`، `LeadHistoryEvent`، `MarketingTemplate`، `MarketingCampaign`، `CampaignRecipient`، `OutboundMessage`، `MessageSuppression`، `LeadOpportunity`. همه `CREATE TABLE` خالص — بدون تغییر مدل‌های موجود، بدون migration مخرب. استقرار: `prisma db push` یا `prisma migrate deploy` طبق رویه فعلی سرور.

## تست

```bash
npm run test:marketing   # ۱۳۵ چک: قراردادهای خالص + سیم‌کشی + سناریوهای DB ایزوله
```

سناریوهای پوشش‌داده‌شده شامل RBAC، تشخیص تکراری، ورود CSV با رضایت مستند، چرخه رضایت/انسداد، گیت تأیید، ایدمپوتنسی صف، لغو رضایت پس از ساخت صف، صداقت ارائه‌دهنده تنظیم‌نشده، سقف فراوانی و ماسک/ممیزی خروجی.
