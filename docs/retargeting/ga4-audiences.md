# راهنمای ساخت ۸ مخاطب GA4 (پراپرتی موجود ویلاسنتو)

مسیر: Admin → پروپرتی GA4 (G-DB4G6MV55Z) → Admin → Audiences → New audience → Create custom

هر مخاطب با شرط رویداد/پارامتر دقیق؛ پنجره پیشنهادی ۳۰ روز (خودتان بر اساس
حجم ترافیک انتخاب کنید). مخاطبان GA4 فقط تحلیلی‌اند؛ بازاریابی مجدد واقعی از
مخاطبان اول‌طرف سامانه انجام می‌شود (audience-service.ts).

| # | مخاطب | شرط (Events + Parameters) |
|---|---|---|
| ۱ | بازدیدکنندگان اجاره | `view_listing` با `transaction_type = RENT` |
| ۲ | بازدیدکنندگان خرید | `view_listing` با `transaction_type = SALE` |
| ۳ | بازدیدکنندگان باغ‌ویلا | `view_listing` با `listing_type = GARDEN_VILLA` |
| ۴ | علاقه‌مندان منطقه خاص | `view_listing` با `region_id = <regionId>` (برای هر منطقه یک مخاطب) |
| ۵ | متصفحان چند آگهی | `view_listing` ≥ ۳ رویداد در بازه (Event count ≥ 3) |
| ۶ | نشان‌کننده‌ها | `favorite_added` (حداقل ۱ بار) |
| ۷ | تکمیل‌کنندگان سرنخ | `lead_submitted` (حداقل ۱ بار) |
| ۸ | تکمیل‌کنندگان رزرو | `booking_completed` (حداقل ۱ بار) |

نکات:
- «Event count ≥ N» در بخش Advanced → Events → include → add condition type "eventCount".
- حذف عضو: گزینه Membership duration پیش‌فرض ۳۰ روز کافی است.
- این مخاطبان به‌تنهایی هیچ پیامی نمی‌فرستند — فقط سگمنت تحلیلی‌اند.
- معادل اول‌طرف هر یک در `audience-service.ts` با همان تعریف‌ها پیاده شده است
  (rent-visitors، buy-visitors، garden-villa-visitors، region-interested،
  multi-listing-viewers، favoriters، lead-completers، bookers).
