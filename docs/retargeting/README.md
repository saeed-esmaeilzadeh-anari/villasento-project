# VilaSento Smart Retargeting — بازاریابی هوشمند و بازگشت مشتری

معماری یکپارچه و اول‌طرف (first-party) برای بازاریابی مجدد، با چهار کانال
(Web Push، تلگرام، بله، اعلان درون‌برنامه‌ای) روی **یک** هسته رضایت‌محور مشترک.

## وضعیت کلی

| کانال | ارائه‌دهنده | وضعیت کد | نیاز به اقدام عملیاتی |
|---|---|---|---|
| Web Push (پیش‌فرض صفر-هزینه) | Native VAPID | ✅ کامل | تولید کلید VAPID + تنظیم env |
| Web Push (اختیاری) | FCM | ✅ کامل | حساب Firebase + service account + web config |
| Web Push (اختیاری) | OneSignal | ✅ کامل | حساب OneSignal + REST key (سقف پلن رایگان: docs/onesignal.md) |
| پیام‌رسان | Telegram | ✅ کامل (بازاستفاده از ربات موجود) | توکن ربات در پنل «ارتباطات و ربات‌ها» |
| پیام‌رسان | Bale | ✅ کامل (بازاستفاده از ربات موجود) | توکن ربات در همان پنل |
| تحلیل | GA4 (پراپرتی موجود G-DB4G6MV55Z) | ✅ کامل | تنظیم GOOGLE_ANALYTICS_ID env |
| کتابخانه رویداد | Prisma (اول‌طرف) | ✅ کامل | هیچ — صفر هزینه |

## معماری

```
src/lib/retargeting/
  types.ts                ← قرارداد مشترک (۱۴ رویداد، scrubbing PII، dedupe، payload SW)
  config.ts               ← تنظیمات + تشخیص آماده‌بودن ارائه‌دهنده‌ها (بدون افشای کلید)
  consent-service.ts      ← دروازه رضایت + ترجیحات هر کانال
  event-service.ts        ← کتابخانه رویداد اول‌طرف (GA4 فقط آینه تحلیلی)
  audience-service.ts     ← ۸ مخاطب اول‌طرف با SQL واقعی + تطبیق SavedSearch
  template-service.ts     ← قالب‌های اعلان با متغیر امن
  notification-service.ts ← نقطه ورود واحد همه اعلان‌ها (consent→prefs→dedupe→ارسال)
  campaign-service.ts     ← چرخه حیات کمپین (ساخت/زمان‌بندی/اجرا/توقف فوری)
  scheduler.ts            ← زمان‌بند خودکار (پنجره روزانه تهران، بدون Cron)
  health.ts               ← وضعیت + پروب اتصال (ابزار تست شبکه ایران)
  messenger-link.ts       ← اتصال حساب↔ربات کاربر + ارسال پیام‌رسان
  providers/webpush.ts    ← VAPID (RFC 8291/8292) با وب‌پوش پکیج
  providers/fcm.ts        ← Admin SDK (import تنبل) + ارسال توکن‌محور
  providers/onesignal.ts  ← REST API فقط-رایگان
  providers/telegram.ts   ← Outbox موجود ربات‌ها
  providers/bale.ts       ← Outbox موجود ربات‌ها
```

## قواعد طلایی (الزامات)

1. **بدون رضایت صریح هیچ ارسالی نیست** — `consent-service.ts` تنها مسیر ورود است.
2. **هرگز دو ارائه‌دهنده برای یک دستگاه** — سرور فقط ارائه‌دهنده فعال را می‌پذیرد؛ کلاینت هم guard دارد.
3. **بدون تکرار ارسال** — `RetargetingDelivery.dedupeKey` UNIQUE؛ تکرار به‌صورت no-op جذب می‌شود.
4. **کلید خصوصی هرگز به مرورگر/DB/گیت نمی‌رود** — فقط env.
5. **تغییر ارائه‌دهنده بدون تغییر منطق کسب‌وکار** — کلاینت/سرور از `/api/retargeting/config` می‌خوانند.
6. **نبود ارائه‌دهنده ≠ شکست سایت** — همه آداپتورها با گارد configured شروع می‌شوند.

## API ها

| مسیر | دسترسی | توضیح |
|---|---|---|
| GET `/api/retargeting/config` | عمومی | ارائه‌دهنده فعال + کلیدهای عمومی |
| POST/GET/DELETE `/api/retargeting/push/subscribe` | عمومی/کاربر | ثبت/لغو اشتراک پوش (دروازه رضایت) |
| POST `/api/retargeting/events` | عمومی | ثبت رویداد (rate-limited، scrub PII) |
| POST `/api/retargeting/notification-click` | عمومی | انتساب کلیک اعلان به کمپین |
| GET/POST/PUT/DELETE `/api/retargeting/bots/link` | کاربر | اتصال حساب به ربات تلگرام/بله |
| GET/POST `/api/admin/retargeting*` | SUPER_ADMIN | پنل ۱۲ بخشی |

## مستندات هر یکپارچگی

- [fcm.md](./fcm.md)
- [onesignal.md](./onesignal.md)
- [ga4.md](./ga4.md) + [ga4-audiences.md](./ga4-audiences.md)
- [telegram-bale.md](./telegram-bale.md)
- [webpush.md](./webpush.md)
- [testing-from-iran.md](./testing-from-iran.md)
