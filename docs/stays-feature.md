# بخش اقامتگاه‌ها (Stays) — راهنمای نسخه جدید

این ماژول، تجربه کامل جستجو و رزرو اقامتگاه (سبک جاباما اما ارتقایافته با هویت ویلاسنتو) را
روی همان معماری موجود (Next.js App Router + Prisma + SQLite) اضافه می‌کند.

## مسیرها (Routes)

| مسیر | توضیح |
| --- | --- |
| `/stay` | همه اقامتگاه‌های قابل رزرو |
| `/stay/mashhad` | نتایج شهر (هر city-slug معتبر) |
| `/stay/santoo-road` | نتایج منطقه واقعی دیتابیس (Region.nameEn: razaviyeh، nazariyeh، chahar-fasl و…) |
| `/stay/{slug}` | صفحه اقامتگاه (مثل `villa-razaviyeh-st-002`) — اگر ref یک آگهی املاک باشد به `/property/{slug}` ریدایرکت می‌شود |

## APIهای جدید

| Endpoint | توضیح |
| --- | --- |
| `GET /api/stays` | جستجوی واقعی اقامتگاه‌ها (cityId/region/types/price/bedrooms/guests/amenities/rating/instant/bbox/sort/page) |
| `GET /api/stays/{idOrSlug}` | جزئیات اقامتگاه + نظرات + مشابه‌ها |
| `GET /api/stays/{idOrSlug}/availability?months=6` | قیمت/وضعیت هر شب (CalendarDay + Booking واقعی) |

ثبت رزرو از همان `POST /api/bookings` موجود استفاده می‌کند (گارد سرطانی `assertAvailable`).

## قواعد کلیدی

- **اقامتگاه قابل رزرو** = `status="PUBLISHED"` و `basePrice > 0` (بدون فیلد جدید در دیتابیس).
- **Availability** در جستجو: `bookings.none` با همان بازه‌نولیِ موتور رزرو
  (`checkIn < checkOut` و `checkOut > checkIn` روی وضعیت‌های فعال) + `calendarDays.none` (شب‌های مسدود).
- **قیمت شبانه**: `CalendarDay.price` (سفارشی) → پنجشنبه/جمعه `weekendPrice` → `basePrice` — دقیقاً همان قاعده `quoteStay`؛ مجموع نمایش‌داده‌شده همیشه با رزرو یکی است.
- **URL با تاریخ شمسی** (فرمت جاباما): `?checkIn=1405-09-03&checkOut=1405-09-08&adults=2&children=1` — تبدیل Jalali↔ISO فقط در `src/lib/fa.ts` (jalaali-js) و `src/lib/stayUrl.ts`؛ منطق داخلی و دیتابیس همیشه ISO است.
- سایر پارامترهای URL: `types,bedrooms,minPrice,maxPrice,amenities,rating,instant,sort,mode,page` — همه قابل اشتراک‌گذاری و حفظ در رفرش/بازگشت.
- **SEO**: canonical برای مسیر تمیز؛ هر پارامتر داینامیک → `noindex,follow`؛ صفحات مقصد فقط با موجودی ≥ ۳ ایندکس می‌شوند؛ JSON-LD نوع `Accommodation`.

## نقشه نشان (Neshan) + MapLibre

- کتابخانه رسمی: `@neshan-maps-platform/maplibre-sdk` (نسخه 5.24.4 — بر پایه maplibre-gl v5) + fallback امن `maplibre-gl` با کاشی OpenStreetMap.
- **کلید (رایگان)**: از [platform.neshan.org](https://platform.neshan.org) ثبت‌نام کنید → محصول «نقشه وب» → کلید را در `.env` بگذارید:
  ```
  NEXT_PUBLIC_NESHAN_MAP_KEY="your-web-map-key"
  ```
  سپس rebuild لازم است (`NEXT_PUBLIC_*` در زمان build جای‌گذاری می‌شوند). بدون کلید، نقشه با استایل OSM بدون خطا کار می‌کند و به‌محض تنظیم کلید، کاشی‌های برداری نشان (استایل light/dark مطابق تم) فعال می‌شود.
- خوشه‌بندی حباب‌دار تعداد + مارکرهای قیمت + همگام‌سازی دوطرفه کارت⇄مارکر + «جستجوی این ناحیه» (bbox) پیاده‌سازی شده است (`src/components/site/StayMap.tsx`).

## داده دمو (فقط INSERT — هیچ رکوردی حذف/تغییر نمی‌کند)

```bash
DATABASE_URL="file:../db/custom.db" bun scripts/seed-stays.ts
```

۱۴ اقامتگاه واقعی در مناطق تأییدشده جاده سنتو/مشهد/شاندیز با تصاویر واقعی (`uploads/2026-11/st-*.jpg`).
اسکریپت idempotent است (کدهای `ST-001`…`ST-014`).

## فایل‌های اصلی

- سرور: `src/server/services/stays.ts`، `src/app/api/stays/**`
- نما: `src/views/StayResultsView.tsx`، `src/views/StayDetailView.tsx` (+Shellها)
- کامپوننت: `NeshanMap`، `StayMap`، `JalaliRangeCalendar`، `GuestsSelector`، `StaySearchHeader`، `StayFilters`، `StayCard`
- قرارداد URL: `src/lib/stayUrl.ts`، تبدیل تاریخ: `src/lib/fa.ts`
