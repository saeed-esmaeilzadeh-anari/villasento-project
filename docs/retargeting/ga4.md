# GA4 — گزارش یکپارچگی

## ۱. قاعده اصلی: بازاستفاده از پراپرتی موجود

- شناسه از env موجود خوانده می‌شود: `GOOGLE_ANALYTICS_ID` (الگوی اعتبارسنجی `^G-[A-Z0-9]+$` در layout).
- **پراپرتی جدیدی ساخته نمی‌شود، gtag دوبار مقداردهی نمی‌شود و اسکریپت gtag.js دوم بارگذاری نمی‌شود.**
- ماژول `src/lib/analytics/ga4.ts` فقط به صف gtag موجود (`window.gtag`) رویداد می‌فرستد؛ وقتی GA4 فعال نیست، silently skip می‌کند.

## ۲. ۱۴ رویداد ساختاریافته و نقاط اتصال واقعی

| رویداد | نقطه اتصال | پارامترها |
|---|---|---|
| view_listing | RetargetingEventTracker (مسیر /property، /l — یک‌بار در هر نشست) | listing_id |
| search_performed | RetargetingEventTracker (hash #/search، یک‌بار در هر نشست) | — |
| favorite_added / favorite_removed | fetch interceptor روی /api/favorites | listing_id |
| contact_clicked | fetch interceptor روی /api/track (kind=CONTACT) | listing_id, listing_type |
| lead_submitted | fetch interceptor روی /api/properties/{id}/visit | listing_id |
| booking_started / booking_completed | fetch interceptor روی /api/bookings POST | listing_id |
| listing_submission_started | مسیر /new-listing (یک‌بار در نشست) | — |
| listing_submission_completed | fetch interceptor روی /api/properties POST | — |
| push_subscribed / push_unsubscribed | PushOptInCard | notification_channel |
| notification_clicked | SW (notificationclick) + RetargetingEventTracker (ntf_click=1) | campaign_id, notification_channel |
| campaign_return_visit | RetargetingEventTracker | campaign_id, notification_channel |

## ۳. پارامترهای مجاز (GA4_PARAM_WHITELIST)

فقط: `listing_id, listing_type, transaction_type, region_id, campaign_id, notification_channel`

**هرگز ارسال نمی‌شود**: شماره تلفن، ایمیل، نام، شناسه ملی، رمز، اطلاعات پرداخت، متن پیام‌ها.
PII با الگوهای `src/lib/retargeting/types.ts → looksLikePii` قبل از ارسال به GA4 و قبل از ذخیره اول‌طرف drop می‌شود.

## ۴. مرزهای GA4 (پاسخ صریح به الزام)

- GA4 در این معماری **فقط مؤلفه تحلیل** است، نه «بانک رویداد عملیاتی اصلی» — مرجع عملیاتی، جدول RetargetingEvent در Prisma است.
- **GA4 به‌تنهایی امکان تبلیغ مجدد رایگان به بازدیدکنندگان قبلی را فراهم نمی‌کند**: مخاطبان GA4 فقط برای سگمنت‌سازی تحلیلی و (در صورت فعال‌سازی بعدی) پیوند با Google Ads استفاده می‌شوند. بازاریابی مجدد رایگان ویلاسنتو از مخاطبان اول‌طرف همین سامانه انجام می‌شود.
- ادغام با Google Ads (پولی/اختیاری) از دامنه این پروژه خارج است و فعال نشده.

## ۵. مخاطبان GA4

راهنمای ساخت هر ۸ مخاطب با شرط دقیق رویداد/پارامتر: [ga4-audiences.md](./ga4-audiences.md)
در پنل، ۸ رکورد معادل (kind=ga4_mirror) به‌عنوان لنگر مستندات نمایش داده می‌شود.

## ۶. تست واقعی

تأیید ساختار کد در `scripts/test-retargeting.mjs` انجام می‌شود (نام‌ها/پارامترها/PII/عدم-dup init).
تحویل رویداد به GA4 در مرورگر واقعی با DebugView گوگل باید پس از تنظیم env تأیید شود — ادعای تحویل بدون آن نمی‌کنیم.
