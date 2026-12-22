# Web Push بومی (VAPID) — ارائه‌دهنده پیش‌فرض صفر-هزینه

## چرا پیش‌فرض؟

بدون هیچ حساب خارجی، بدون تحریم‌پذیری گوگل/ونسا، بدون وابستگی مالی:
کلیدها لوکال تولید می‌شوند و ارسال مستقیم از سرور ویلاسنتو انجام می‌شود
(RFC 8291 رمزنگاری payload + RFC 8292 VAPID). فقط پکیج استاندارد `web-push`.

## راه‌اندازی (یک‌بار)

```bash
npx web-push generate-vapid-keys
# خروجی: Public Key + Private Key
```

`.env`:
```bash
WEBPUSH_VAPID_PUBLIC_KEY=      # عمومی — از API به مرورگر می‌رود
WEBPUSH_VAPID_PRIVATE_KEY=     # فقط سرور — هرگز commit/DB/مرورگر نشود
WEBPUSH_VAPID_SUBJECT="mailto:support@vilasento.ir"
```

سپس در پنل: بازاریابی هوشمند → ارائه‌دهنده پوش → «وب‌پوش بومی VAPID».

## پیاده‌سازی

| الزام | محل |
|---|---|
| SW ثبت و بازاستفاده | `public/sw.js` — push / notificationclick / pushsubscriptionchange |
| مجوز مرورگر | PushOptInCard (یک بار درخواست، پیام فارسی، بدون اسپم) |
| اشتراک → سرور | POST /api/retargeting/push/subscribe {provider:"webpush", endpoint, keys} |
| ذخیره در Prisma | PushSubscription (endpoint UNIQUE، p256dh/auth) |
| اتصال به کاربر | userId از نشست؛ مهمان فقط با retargeting.anonymousPush + رضایت |
| کلیک و deep link | notificationclick → باز/فوکوس + ntf_click → انتساب کمپین |
| پاک‌سازی توکن منقضی | 404/410 → INVALID → غیرفعال‌سازی + sweep روزانه |
| لاگ تحویل/خطا | RetargetingDelivery + retry برای 429/5xx |
| جلوگیری از تکرار | dedupeKey UNIQUE |
| ترجیحات/لغو | NotificationPreference.push + DELETE subscribe |

## تست تحویل واقعی

نیازمند: تنظیم کلیدهای VAPID + یک مرورگر واقعی + اجرای سایت (HTTPS یا localhost).
مرحله: فعال‌سازی اعلان در مرورگر → پنل «ارسال پیام آزمایشی به من» → بررسی اعلان + ردیف SENT.
در sandbox فقط ساختار کد و زنجیره گیت‌ها تست خودکار شد (`npm run test:retargeting`) — ادعای تحویل نمی‌کنیم.
