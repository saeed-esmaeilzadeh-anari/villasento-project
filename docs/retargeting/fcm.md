# FCM (Firebase Cloud Messaging) — گزارش یکپارچگی

## ۱. وضعیت پیاده‌سازی: کامل (کد) — ارسال واقعی نیازمند اعتبارنامه

| الزام | وضعیت |
|---|---|
| Modular Web SDK سمت کلاینت | ✅ `import("firebase/app")` + `import("firebase/messaging")` در PushOptInCard |
| مقداردهی اولیه از env | ✅ فقط وقتی NEXT_PUBLIC_FIREBASE_* تنظیم شده باشد |
| مدیریت مجوز مرورگر | ✅ Notification.requestPermission + پیام خطای فارسی |
| معماری Service Worker | ✅ `public/firebase-messaging-sw.js` (الگوی رسمی FCM) — فقط وقتی provider=fcm ثبت می‌شود |
| تولید/بازتولید توکن | ✅ getToken با vapidKey؛ بازثبت با pushsubscriptionchange (sw.js) |
| اتصال امن توکن به کاربر احرازشده | ✅ POST /api/retargeting/push/subscribe با نشست کوکی |
| ذخیره توکن + متادیتا در Prisma | ✅ مدل PushSubscription |
| اشتراک ناشناس فقط با رضایت | ✅ گیت سرور retargeting.anonymousPush + رکورد رضایت |
| مدیریت کلیک + deep link | ✅ notificationclick → باز/فوکوس صفحه ملک با پارامترهای انتساب |
| پاک‌سازی توکن نامعتبر/منقضی | ✅ کلاس‌بندی خطای registration-token-not-registered → INVALID + sweep روزانه |
| ارسال سمت سرور با Admin SDK | ✅ firebase-admin با dynamic import؛ credentials فقط از env |
| لاگ تحویل و مدیریت خطا | ✅ RetargetingDelivery (SENT/FAILED/INVALID/QUEUED + retry/backoff برای خطای retryable) |
| ترجیحات و لغو اشتراک | ✅ NotificationPreference.push + DELETE subscribe |
| جلوگیری از ارسال تکراری | ✅ dedupeKey UNIQUE |
| صحنه‌های اعلان (۵ سناریو) | ✅ triggerListingPublished / triggerPriceDrop / triggerListingUpdated / triggerIncompleteSubmission / triggerRecommendation |
| امنیت service account | ✅ هرگز در کد/گیت/DB/مرورگر نیست؛ فقط FIREBASE_SERVICE_ACCOUNT_B64 |

## ۲. فایل‌های تغییر یافته

- `src/lib/retargeting/providers/fcm.ts` (جدید)
- `src/components/retargeting/PushOptInCard.tsx` (جدید — مسیر fcm)
- `public/firebase-messaging-sw.js` (جدید)
- `src/app/api/retargeting/push/[action]/route.ts` (جدید)
- `package.json` — وابستگی‌های `firebase` (وب) و `firebase-admin` (سرور)

## ۳. متغیرهای محیطی

```bash
# عمومی (طراحی‌شده برای مرورگر — شناسه‌های عمومی FCM)
NEXT_PUBLIC_FIREBASE_API_KEY=
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=
NEXT_PUBLIC_FIREBASE_PROJECT_ID=
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=
NEXT_PUBLIC_FIREBASE_APP_ID=
NEXT_PUBLIC_FIREBASE_VAPID_KEY=

# فقط سرور — هرگز commit نشود
FIREBASE_SERVICE_ACCOUNT_B64=   # JSON کامل حساب سرویس (base64 توصیه‌می‌شود)
```

## ۴. راه‌اندازی حساب خارجی (کنسول Firebase)

1. در کنسول Firebase پروژه بسازید (یا از پروژه موجود استفاده کنید).
2. «Cloud Messaging» → Web Push certificates → کلید VAPID جفت (برای NEXT_PUBLIC_FIREBASE_VAPID_KEY).
3. Project settings → General → Your apps → Web app → مقادیر پیکربندی وب را بردارید.
4. Service account → generate new private key → محتوا را base64 کنید → FIREBASE_SERVICE_ACCOUNT_B64.
5. هاست در ایران: اگر سرور به `oauth2.googleapis.com` / `fcm.googleapis.com` دسترسی ندارد، مسیر ارسال سرور شکست می‌خورد (پروب بخش سلامت آن را نشان می‌دهد) — ارائه‌دهنده فعال را روی webpush یا onesignal بگذارید.

## ۵. محدودیت‌ها

- FCM رایگان است اما **قابل‌اعتماد بودن دسترسی از شبکه ایران باید در هر استقرار تأیید شود** (پروب داخلی + مستندات testing-from-iran.md).
- ارسال از سرورِ داخل ایران به endpointهای گوگل ممکن است فیلتر/تحریم باشد؛ اگر سایت روی هاست خارج از ایران است مشکلی نیست.
- پیام‌های background در iOS فقط با نصب PWA (Add to Home Screen) پشتیبانی می‌شوند — محدودیت خود iOS، نه کد.

## ۶. نتیجه تست تحویل واقعی

**در این مرحله انجام نشد** — هیچ اعتبارنامه واقعی Firebase در محیط توسعه موجود نیست و الزام کار «ادعای موفقیت بدون تحویل واقعی ممنوع» است. پس از تنظیم env، دو مرحله لازم است:
1. دکمه «ارسال پیام آزمایشی به من» در پنل (action=push.test).
2. ثبت‌اشتراک واقعی در مرورگر + بررسی ردیف SENT در «تاریخچه ارسال».

تا پیش از آن، FCM در دسته «② نیاز به اعتبارنامه» است.
