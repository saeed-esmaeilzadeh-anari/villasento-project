# OneSignal — گزارش یکپارچگی (ارائه‌دهنده مشروط)

## ۱. بررسی پلن رایگان (انجام شد — ۲۰۲۶-۱۲، منابع پایین صفحه)

| قابلیت | وضعیت پلن رایگان | استفاده در کد |
|---|---|---|
| Web Push | رایگان تا **~۱۰,۰۰۰ مشترک در هر ارسال** | ✅ فقط ارسال با player id صریح (include_player_ids) |
| Mobile Push | از ۲۰۲۶-۱۰ سقف ۱,۰۰۰ MAU | این پروژه فقط وب است — بی‌اثر |
| Segmentation پیشرفته / A/B / Journeys | پولی | ❌ استفاده نشده |
| ایمیل ۱۰k/ماه | رایگان | خارج از دامنه این یکپارچگی |
| Safari Web Push (APNs cert) | نیازمند حساب پولی | ❌ `isSafari: false` صریح |

منابع (بازدید ۲۰۲۶-۱۲، رتبه‌بندی بر اساس رسمی‌ترین منبع):
- رسمی: onesignal.com/pricing — «10000 free web push… unlimited mobile push for up to 1000 monthly active users»
- رسمی: onesignal.com/blog/understanding-onesignals-pricing و /whats-changing-on-onesignals-free-plan
- فرعی: engagepop.com، pushwoosh.com، sequenzy.com، notifly.io (تأیید مستقل سقف ۱۰,۰۰۰ ارسال و $0.004)

**نتیجه**: OneSignal برای فاز اولیه (کمتر از ~۱۰k مشترک) قابل استفاده رایگان است.
هیچ قابلیت پولی در کد فعال نشده و در صورت خطای قابلیت-پولی، خطا گزارش می‌شود نه retry کور.

## ۲. وضعیت پیاده‌سازی: کامل (کد) — ارسال واقعی نیازمند اعتبارنامه

- SDK رسمی وب: `OneSignalSDK.page.js` از CDN رسمی + `public/OneSignalSDKWorker.js` (الگوی رسمی importScripts).
- مقداردهی: فقط وقتی `NEXT_PUBLIC_ONESIGNAL_APP_ID` تنظیم و مدیر آن را فعال انتخاب کرده باشد.
- درخواست مجوز صریح: `registerForPushNotifications` + ثبت در API ویلاسنتو پس از دریافت player id.
- اشتراک/لغو: POST/DELETE `/api/retargeting/push/subscribe` با provider=onesignal.
- ارتباط هویت: endpoint = player id در PushSubscription؛ اتصال به userId وقتی لاگین است.
- ارسال کمپین: REST `POST /api/v1/notifications` با Authorization: Basic REST key (فقط سرور).
- رهگیری تحویل/کلیک: notificationclick → `/api/retargeting/notification-click` → RetargetingDelivery.CLICKED.
- اشتراک نامعتبر: خطای 4xx نامعتبر → INVALID + غیرفعال‌سازی اشتراک.
- رعایت رضایت و ترجیحات: همان دروازه مشترک consent-service (بدون استثنا).

## ۳. متغیرهای محیطی

```bash
NEXT_PUBLIC_ONESIGNAL_APP_ID=     # شناسه عمومی
ONESIGNAL_REST_API_KEY=           # فقط سرور — هرگز به مرورگر نرود
```

## ۴. راه‌اندازی دستی (داشبورد OneSignal)

1. حساب رایگان بسازید → App جدید (Web Push).
2. «Site Settings» → دامنه سایت را ثبت کنید (HTTPS الزامی).
3. فایل `OneSignalSDKWorker.js` در ریشه دامنه باید در دسترس باشد — از قبل در `public/` هست.
4. App ID و REST API Key را در env بگذارید و در پنل، ارائه‌دهنده فعال را onesignal کنید.

## ۵. دسترسی از ایران

CDN `cdn.onesignal.com` و API `onesignal.com` معمولاً از ایران در دسترس‌اند، اما
تأیید نهایی با پروب داخلی (بخش سلامت ارائه‌دهندگان) انجام شود — الگوی تست در
testing-from-iran.md. ادعای بدون تست نمی‌کنیم.

## ۶. نتیجه تست تحویل واقعی

**انجام نشد** (بدون اعتبارنامه) — دسته «② نیاز به اعتبارنامه + ③ تنظیم دستی داشبورد».
